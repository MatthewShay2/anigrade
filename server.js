// AniGrade API: Express + Postgres + JWT.  Run: npm i express pg bcryptjs jsonwebtoken express-rate-limit
const express = require("express");
const { Pool } = require("pg");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const rateLimit = require("express-rate-limit");
const path = require("path");
// Payments are optional at first: without a Stripe key the shop shows items but checkout says "not set up yet".
const stripe = process.env.STRIPE_SECRET_KEY ? require("stripe")(process.env.STRIPE_SECRET_KEY) : null;
const catalog = require("./catalog");
const PUBLIC_URL = process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || "http://localhost:3000";

const db = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DATABASE_SSL === "1" ? { rejectUnauthorized: false } : undefined });
const SECRET = process.env.JWT_SECRET; // required: a long random string
if (!SECRET) throw new Error("Set JWT_SECRET");

const app = express();
// --- Stripe webhook: the only place purchases are granted. It must read the raw body, so it comes before express.json. ---
app.post("/stripe/webhook", express.raw({ type: "application/json" }), async (req, res) => {
  if (!stripe) return res.status(503).send("Payments are not set up");
  let event;
  try { event = stripe.webhooks.constructEvent(req.body, req.headers["stripe-signature"], process.env.STRIPE_WEBHOOK_SECRET); }
  catch { return res.status(400).send("Bad signature"); }
  try {
    if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
      const s = event.data.object;
      if (s.payment_status === "paid") {
        const userId = +s.client_reference_id;
        const ids = (s.metadata?.items || "").split(",").filter((id) => catalog.items[id]);
        const client = await db.connect();
        try {
          await client.query("begin");
          const ins = await client.query(
            "insert into purchases(stripe_session_id,user_id,items,amount_cents) values($1,$2,$3,$4) on conflict do nothing",
            [s.id, userId, ids, s.amount_total]);
          if (ins.rowCount) for (const id of ids)
            await client.query("insert into user_items(user_id,item_id) values($1,$2) on conflict do nothing", [userId, id]);
          await client.query("commit");
        } catch (e) { await client.query("rollback"); throw e; } finally { client.release(); }
      }
    }
    res.json({ received: true });
  } catch (e) { console.error(e); res.status(500).send("Retry"); } // Stripe retries on a non-2xx
});

app.get("/healthz", (req, res) => res.send("ok")); // lets the host check the app is alive
app.use(express.json({ limit: "20kb" }));
app.use(rateLimit({ windowMs: 60_000, limit: 120 }));
// The page itself is one file next to this one. Only that file is served (never the rest of the folder).
const PAGE = path.join(__dirname, "index.html");
app.get(["/", "/index.html"], (req, res) => res.sendFile(PAGE, (err) => { if (err) res.status(500).type("text").send("AniGrade is running, but index.html is missing from the repository. Upload index.html next to server.js and redeploy."); }));

const wrap = (fn) => (req, res) => fn(req, res).catch((e) => { console.error(e); res.status(500).json({ error: "Server error" }); });
const sign = (u) => jwt.sign({ id: u.id, name: u.name }, SECRET, { expiresIn: "30d" });
function auth(req, res, next) {
  try { req.user = jwt.verify((req.headers.authorization || "").replace("Bearer ", ""), SECRET); next(); }
  catch { res.status(401).json({ error: "Sign in required" }); }
}

// --- Accounts ---
app.post("/auth/signup", wrap(async (req, res) => {
  const { name, password } = req.body;
  if (!name || name.length < 2 || name.length > 20 || !password || password.length < 8)
    return res.status(400).json({ error: "Name needs 2-20 characters and password at least 8." });
  try {
    const { rows } = await db.query("insert into users(name,pw_hash) values($1,$2) returning id,name", [name, await bcrypt.hash(password, 12)]);
    res.json({ token: sign(rows[0]) });
  } catch (e) { res.status(e.code === "23505" ? 409 : 500).json({ error: e.code === "23505" ? "That name is taken." : "Server error" }); }
}));
app.post("/auth/login", wrap(async (req, res) => {
  const { rows } = await db.query("select * from users where name=$1", [req.body.name]);
  if (!rows[0] || !(await bcrypt.compare(req.body.password || "", rows[0].pw_hash)))
    return res.status(401).json({ error: "Wrong name or password." });
  res.json({ token: sign(rows[0]) });
}));

// --- Everything the signed-in user has saved, in one request ---
app.get("/me", auth, wrap(async (req, res) => {
  const id = req.user.id;
  const [r, w, p, e, f, u, o, fc] = await Promise.all([
    db.query("select anime_id, score, review, created_at from ratings where user_id=$1", [id]),
    db.query("select anime_id from watchlist where user_id=$1", [id]),
    db.query("select anime_id, episodes_watched from progress where user_id=$1", [id]),
    db.query("select anime_id, episode, score, review, spoiler, updated_at from episode_ratings where user_id=$1", [id]),
    db.query("select followee_id from follows where follower_id=$1", [id]),
    db.query("select bio, color, favorites, equipped from users where id=$1", [id]),
    db.query("select item_id from user_items where user_id=$1", [id]),
    db.query("select count(*)::int as n from follows where followee_id=$1", [id]),
  ]);
  const out = { id, name: req.user.name, r: {}, w: w.rows.map((x) => x.anime_id), p: {}, er: {}, ev: {}, sp: {}, et: {}, f: f.rows.map((x) => x.followee_id), bio: u.rows[0].bio, color: u.rows[0].color, favorites: u.rows[0].favorites, own: o.rows.map((x) => x.item_id), eq: u.rows[0].equipped, followers: fc.rows[0].n };
  r.rows.forEach((x) => { out.r[x.anime_id] = { s: x.score, x: x.review || "", ts: +new Date(x.created_at) }; });
  p.rows.forEach((x) => { out.p[x.anime_id] = x.episodes_watched; });
  e.rows.forEach((x) => {
    const k = x.anime_id + "-" + x.episode;
    if (x.score != null) (out.er[x.anime_id] = out.er[x.anime_id] || {})[x.episode] = x.score;
    if (x.review) (out.ev[x.anime_id] = out.ev[x.anime_id] || {})[x.episode] = x.review;
    if (x.spoiler) out.sp[k] = 1;
    out.et[k] = +new Date(x.updated_at);
  });
  res.json(out);
}));

app.put("/me/profile", auth, wrap(async (req, res) => {
  const bio = String(req.body.bio || "").slice(0, 160);
  const color = /^#[0-9a-fA-F]{6}$/.test(req.body.color) ? req.body.color : "#1b1740";
  const wanted = [...new Set((Array.isArray(req.body.favorites) ? req.body.favorites : []).map(Number))].slice(0, 3);
  const { rows } = await db.query("select id from anime where id = any($1::int[])", [wanted]);
  const real = new Set(rows.map((x) => x.id));
  await db.query("update users set bio=$1, color=$2, favorites=$3 where id=$4", [bio, color, wanted.filter((i) => real.has(i)), req.user.id]);
  res.sendStatus(204);
}));

// --- Shop ---
app.get("/shop", (req, res) => {
  const items = {}, bundles = {};
  for (const [id, it] of Object.entries(catalog.items)) items[id] = it.cents;
  for (const [id, b] of Object.entries(catalog.bundles)) bundles[id] = b.cents;
  res.json({ items, bundles });
});
app.post("/shop/checkout", auth, wrap(async (req, res) => {
  if (!stripe) return res.status(503).json({ error: "Payments are not set up yet." });
  let ids, name, cents;
  if (req.body.bundle) {
    const b = catalog.bundles[req.body.bundle];
    if (!b) return res.status(400).json({ error: "No such bundle." });
    ids = b.items; name = b.name; cents = b.cents;
  } else {
    ids = [...new Set(Array.isArray(req.body.items) ? req.body.items : [])].slice(0, 10);
    if (!ids.length || !ids.every((id) => catalog.items[id])) return res.status(400).json({ error: "No such item." });
    ids = ids.filter((id) => catalog.items[id].cents > 0); // free items are never sold
    if (!ids.length) return res.status(400).json({ error: "That item is free. Just equip it." });
    name = ids.length === 1 ? catalog.items[ids[0]].name : "AniGrade items";
    cents = ids.reduce((n, id) => n + catalog.items[id].cents, 0);
  }
  const { rows } = await db.query("select item_id from user_items where user_id=$1 and item_id = any($2::text[])", [req.user.id, ids]);
  if (rows.length === ids.length) return res.status(409).json({ error: "You already own this." });
  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    client_reference_id: String(req.user.id),
    line_items: [{ quantity: 1, price_data: { currency: "usd", unit_amount: cents, product_data: { name: "AniGrade: " + name } } }],
    metadata: { items: ids.join(",") },
    success_url: PUBLIC_URL + "/?paid=1",
    cancel_url: PUBLIC_URL + "/?paid=0",
  });
  res.json({ url: session.url });
}));
app.put("/me/equip", auth, wrap(async (req, res) => {
  const { rows } = await db.query("select item_id from user_items where user_id=$1", [req.user.id]);
  const owned = new Set(rows.map((r) => r.item_id)), eq = {};
  for (const kind of ["theme", "bg", "banner", "pic"]) {
    const id = req.body[kind];
    const it = catalog.items[id];
    if (id && it?.k === kind && (it.cents === 0 || owned.has(id))) eq[kind] = id;
  }
  await db.query("update users set equipped=$1 where id=$2", [eq, req.user.id]);
  res.sendStatus(204);
}));

// --- Who follows someone / who they follow (people only: name, color, picture) ---
for (const kind of ["followers", "following"]) {
  const [joinCol, whereCol] = kind === "followers" ? ["follower_id", "followee_id"] : ["followee_id", "follower_id"];
  app.get("/users/:id/" + kind, auth, wrap(async (req, res) => {
    const id = +req.params.id;
    if (!id) return res.status(404).json({ error: "No such user." });
    const { rows } = await db.query(
      `select u.id, u.name, u.color, coalesce(u.equipped->>'pic', u.equipped->>'icon') as pic
       from follows f join users u on u.id = f.${joinCol} where f.${whereCol} = $1 order by u.name limit 200`, [id]);
    res.json(rows);
  }));
}

// --- Another user's public profile: what they rated, what they watched, their written reviews ---
app.get("/users/:id", auth, wrap(async (req, res) => {
  const id = +req.params.id;
  const u = await db.query("select id, name, bio, color, favorites, equipped from users where id=$1", [id]);
  if (!u.rows[0]) return res.status(404).json({ error: "No such user." });
  const [r, p, e, fr, fg, mine] = await Promise.all([
    db.query("select anime_id, score, review, created_at from ratings where user_id=$1 order by created_at desc", [id]),
    db.query("select anime_id, episodes_watched from progress where user_id=$1 and episodes_watched > 0", [id]),
    db.query("select anime_id, episode, score, review, spoiler, updated_at from episode_ratings where user_id=$1 and review is not null order by updated_at desc limit 50", [id]),
    db.query("select count(*)::int as n from follows where followee_id=$1", [id]),
    db.query("select count(*)::int as n from follows where follower_id=$1", [id]),
    db.query("select 1 from follows where follower_id=$1 and followee_id=$2", [req.user.id, id]),
  ]);
  res.json({ ...u.rows[0], favorites: u.rows[0].favorites, rated: r.rows, progress: p.rows, reviews: e.rows,
    // followers excludes the viewer; the page adds 1 while the viewer is following
    followers: Math.max(0, fr.rows[0].n - (mine.rowCount ? 1 : 0)), following: fg.rows[0].n });
}));

// --- Catalog with community score ---
// --- Catalog: search finds anything. Titles we do not have yet are looked up on AniList and saved. ---
const norm = (t) => String(t || "").toLowerCase().replace(/[^a-z0-9]/g, "");
const ANILIST_FIELDS = "id title { romaji english } seasonYear episodes genres description(asHtml: false) coverImage { large } popularity";
async function saveMedia(m) {
  const title = m.title.english || m.title.romaji;
  if (!m.id || !title) return;
  const names = [norm(m.title.english), norm(m.title.romaji)].filter(Boolean);
  // Same title already here (for example one of the starter titles)? Fill in its details instead of adding a duplicate.
  const up = await db.query(
    `update anime set alt_title=coalesce(alt_title,$1), popularity=coalesce(popularity,$2), poster_url=coalesce(poster_url,$3)
     where id=$4 or regexp_replace(lower(title),'[^a-z0-9]','','g') = any($5::text[])`,
    [m.title.romaji, m.popularity, m.coverImage && m.coverImage.large, m.id, names]);
  if (up.rowCount) return;
  const desc = (m.description || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 400);
  await db.query(
    "insert into anime(id,title,alt_title,year,episodes,genres,synopsis,poster_url,popularity) values($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict (id) do nothing",
    [m.id, title, m.title.romaji, m.seasonYear, m.episodes || 1, m.genres || [], desc, m.coverImage && m.coverImage.large, m.popularity]);
}
const lookedUp = new Map(); // search text -> time, so the same search does not hit AniList again for 10 minutes
async function searchAniList(q) {
  const key = q.toLowerCase(), now = Date.now();
  if (now - (lookedUp.get(key) || 0) < 600000) return;
  if (lookedUp.size > 500) lookedUp.clear();
  lookedUp.set(key, now);
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 4000);
  try {
    const res = await fetch("https://graphql.anilist.co", { method: "POST", signal: ctl.signal,
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ query: `query($s:String){ Page(perPage:10){ media(search:$s, type:ANIME, isAdult:false, sort:SEARCH_MATCH){ ${ANILIST_FIELDS} } } }`, variables: { s: q } }) });
    if (!res.ok) return;
    const json = await res.json();
    for (const m of (json.data && json.data.Page.media) || []) await saveMedia(m);
  } catch { /* AniList slow or down: just show what we already have */ } finally { clearTimeout(timer); }
}
const LIST_SQL = `select a.*, round(avg(r.score)::numeric,1) as avg_score, count(r.*)::int as n
  from anime a left join ratings r on r.anime_id=a.id
  where ($1::text is null or strpos(lower(a.title),lower($1))>0 or strpos(lower(coalesce(a.alt_title,'')),lower($1))>0)
    and ($2::text is null or $2 = any(a.genres))
    and ($3::int[] is null or a.id = any($3))
  group by a.id order by n desc, a.popularity desc nulls last, a.id limit $4 offset $5`;
// GET /anime?q=text  |  ?genre=Action  |  ?ids=1,2,3  |  &limit=&offset=
app.get("/anime", wrap(async (req, res) => {
  const q = String(req.query.q || "").trim().slice(0, 80) || null;
  const genre = String(req.query.genre || "").slice(0, 40) || null;
  const ids = req.query.ids ? String(req.query.ids).split(",").map(Number).filter(Number.isInteger).slice(0, 300) : null;
  if (ids && !ids.length) return res.json([]);
  const limit = ids ? 300 : Math.min(+req.query.limit || 100, 100), offset = ids ? 0 : Math.max(+req.query.offset || 0, 0);
  const run = () => db.query(LIST_SQL, [q, genre, ids, limit, offset]);
  let { rows } = await run();
  if (q && q.length >= 2 && rows.length < 8) { await searchAniList(q); rows = (await run()).rows; }
  res.json(rows);
}));

// --- Rate, review, progress, watchlist ---
app.put("/ratings/:animeId", auth, wrap(async (req, res) => {
  const score = +req.body.score, review = String(req.body.review || "").slice(0, 400);
  if (!(score >= 1 && score <= 10)) return res.status(400).json({ error: "Score must be 1-10." });
  // The overall rating unlocks only after every episode is watched.
  const { rows: pr } = await db.query(
    `select a.episodes, coalesce(p.episodes_watched,0) as seen
     from anime a left join progress p on p.anime_id=a.id and p.user_id=$1 where a.id=$2`, [req.user.id, +req.params.animeId]);
  if (!pr[0]) return res.status(404).json({ error: "No such anime." });
  if (pr[0].seen < (pr[0].episodes || 1)) return res.status(403).json({ error: "Finish the anime before rating it overall." });
  await db.query(
    `insert into ratings(user_id,anime_id,score,review) values($1,$2,$3,$4)
     on conflict (user_id,anime_id) do update set score=$3, review=$4, created_at=now()`,
    [req.user.id, +req.params.animeId, score, review]);
  res.sendStatus(204);
}));
app.delete("/ratings/:animeId", auth, wrap(async (req, res) => {
  await db.query("delete from ratings where user_id=$1 and anime_id=$2", [req.user.id, +req.params.animeId]);
  res.sendStatus(204);
}));
app.put("/progress/:animeId", auth, wrap(async (req, res) => {
  await db.query(
    `insert into progress values($1,$2,$3) on conflict (user_id,anime_id) do update set episodes_watched=$3`,
    [req.user.id, +req.params.animeId, Math.max(0, +req.body.episodes | 0)]);
  res.sendStatus(204);
}));
app.put("/watchlist/:animeId", auth, wrap(async (req, res) => {
  await db.query("insert into watchlist values($1,$2) on conflict do nothing", [req.user.id, +req.params.animeId]);
  res.sendStatus(204);
}));
app.delete("/watchlist/:animeId", auth, wrap(async (req, res) => {
  await db.query("delete from watchlist where user_id=$1 and anime_id=$2", [req.user.id, +req.params.animeId]);
  res.sendStatus(204);
}));

// --- Per-episode ratings (the overall rating above stays separate) ---
app.put("/ratings/:animeId/episodes/:ep", auth, wrap(async (req, res) => {
  const animeId = +req.params.animeId, ep = +req.params.ep;
  const score = req.body.score == null ? null : +req.body.score;
  const review = req.body.review ? String(req.body.review).slice(0, 400) : null;
  const spoiler = !!req.body.spoiler;
  if (score === null && !review) return res.status(400).json({ error: "Send a score or a review (use DELETE to clear)." });
  if (score !== null && !(score >= 1 && score <= 10)) return res.status(400).json({ error: "Score must be 1-10." });
  const { rows } = await db.query("select episodes from anime where id=$1", [animeId]);
  if (!rows[0] || !(ep >= 1 && ep <= (rows[0].episodes || 1))) return res.status(400).json({ error: "No such episode." });
  await db.query(
    `insert into episode_ratings(user_id,anime_id,episode,score,review,spoiler) values($1,$2,$3,$4,$5,$6)
     on conflict (user_id,anime_id,episode) do update set score=$4, review=$5, spoiler=$6, updated_at=now()`,
    [req.user.id, animeId, ep, score, review, spoiler]);
  res.sendStatus(204);
}));
app.delete("/ratings/:animeId/episodes/:ep", auth, wrap(async (req, res) => {
  await db.query("delete from episode_ratings where user_id=$1 and anime_id=$2 and episode=$3", [req.user.id, +req.params.animeId, +req.params.ep]);
  res.sendStatus(204);
}));
app.get("/anime/:animeId/episodes/:ep/reviews", wrap(async (req, res) => {
  const { rows } = await db.query(
    `select u.name, e.score, e.review, e.spoiler, e.updated_at from episode_ratings e join users u on u.id=e.user_id
     where e.anime_id=$1 and e.episode=$2 and e.review is not null order by e.updated_at desc limit 30`,
    [+req.params.animeId, +req.params.ep]);
  res.json(rows);
}));
app.get("/anime/:animeId/episodes", wrap(async (req, res) => {
  const { rows } = await db.query(
    `select episode, round(avg(score)::numeric,1) as avg_score, count(score)::int as n
     from episode_ratings where anime_id=$1 group by episode order by episode`, [+req.params.animeId]);
  res.json(rows);
}));

// --- Follows and feed ---
app.put("/follow/:userId", auth, wrap(async (req, res) => {
  if (+req.params.userId === req.user.id) return res.status(400).json({ error: "You can't follow yourself." });
  await db.query("insert into follows values($1,$2) on conflict do nothing", [req.user.id, +req.params.userId]);
  res.sendStatus(204);
}));
app.delete("/follow/:userId", auth, wrap(async (req, res) => {
  await db.query("delete from follows where follower_id=$1 and followee_id=$2", [req.user.id, +req.params.userId]);
  res.sendStatus(204);
}));
app.get("/feed", auth, wrap(async (req, res) => {
  const onlyFollowing = req.query.following === "1";
  // Overall reviews and episode reviews in one stream; episode is null for an overall review.
  const { rows } = await db.query(
    `select * from (
       select r.created_at, r.score, r.review, null::int as episode, false as spoiler, u.id as user_id, u.name, u.color, coalesce(u.equipped->>'pic', u.equipped->>'icon') as pic, a.id as anime_id, a.title
       from ratings r join users u on u.id=r.user_id join anime a on a.id=r.anime_id
       union all
       select e.updated_at, e.score, e.review, e.episode, e.spoiler, u.id, u.name, u.color, coalesce(u.equipped->>'pic', u.equipped->>'icon'), a.id, a.title
       from episode_ratings e join users u on u.id=e.user_id join anime a on a.id=e.anime_id
       where e.review is not null
     ) f
     where ($2::boolean = false or f.user_id = $1 or f.user_id in (select followee_id from follows where follower_id=$1))
     order by f.created_at desc limit 50`, [req.user.id, onlyFollowing]);
  res.json(rows);
}));

// --- Trending: most reviews in the last 7 days ---
app.get("/trending", wrap(async (req, res) => {
  const { rows } = await db.query(
    `select a.id, a.title, count(*)::int as reviews_this_week, round(avg(r.score)::numeric,1) as avg_score
     from ratings r join anime a on a.id=r.anime_id
     where r.created_at > now() - interval '7 days'
     group by a.id order by reviews_this_week desc, avg_score desc limit 10`);
  res.json(rows);
}));

// First start on an empty database: create the tables, add the starter titles, then fetch cover art in the background.
async function setup() {
  const fs = require("fs");
  for (const f of ["index.html", "schema.sql", "seed.sql", "catalog.js", "import-anilist.js"])
    if (!fs.existsSync(path.join(__dirname, f))) console.error("MISSING FILE: " + f + " (upload it next to server.js)");
  const { rows } = await db.query("select to_regclass('public.users') as t");
  if (rows[0].t) {
    // Existing database: add the catalog columns if they are new, and fill the catalog if it is still small.
    await db.query("alter table anime add column if not exists alt_title text; alter table anime add column if not exists popularity int");
    await db.query("create table if not exists app_meta (key text primary key, value text)");
    const done = await db.query("select 1 from app_meta where key='catalog_full'");
    return !done.rowCount; // the full import writes this marker when it finishes; until then, try again on each start
  }
  await db.query(fs.readFileSync(path.join(__dirname, "schema.sql"), "utf8"));
  await db.query(fs.readFileSync(path.join(__dirname, "seed.sql"), "utf8"));
  console.log("Database created and seeded");
  return true;
}
function importCovers() {
  const { execFile } = require("child_process"), run = (args) => new Promise((r) => execFile(process.execPath, ["import-anilist.js", ...args], { cwd: __dirname, env: process.env, timeout: 3600000 }, (e, out) => { console.log(out || (e && e.message)); r(); }));
  run(["top", "all"]).then(() => run(["covers"])); // best effort: the app works without covers
}
setup().then((fresh) => {
  app.listen(process.env.PORT || 3000, () => console.log("AniGrade API running"));
  if (fresh) importCovers();
}).catch((e) => { console.error("Could not start:", e.message); process.exit(1); });
