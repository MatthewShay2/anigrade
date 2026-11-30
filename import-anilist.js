// Adds real cover art (and optionally more titles) from AniList.
//   DATABASE_URL=... node import-anilist.js covers     fill poster_url for titles already in your database
//   DATABASE_URL=... node import-anilist.js top 1000   import the 1000 most popular titles
//   DATABASE_URL=... node import-anilist.js top all     import every non-adult title on AniList (about 20,000; takes ~10 minutes)
// Needs Node 18+ and network access. Cover images stay hosted by AniList; the database stores only their URLs.
const { Pool } = require("pg");
const db = new Pool({ connectionString: process.env.DATABASE_URL });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FIELDS = "id title { romaji english } seasonYear episodes genres description(asHtml: false) coverImage { large } popularity";
const clean = (t) => (t || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 400);

async function gql(query, variables) {
  for (let tries = 0; tries < 3; tries++) {
    const res = await fetch("https://graphql.anilist.co", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ query, variables }),
    });
    if (res.status === 429) { await sleep((+res.headers.get("retry-after") || 30) * 1000); continue; }
    const json = await res.json();
    if (json.errors) throw new Error(json.errors[0].message);
    return json.data;
  }
  throw new Error("AniList rate limit hit; try again in a minute.");
}

async function covers() {
  const { rows } = await db.query("select id, title from anime where poster_url is null order by id");
  for (const a of rows) {
    try {
      const { Media } = await gql(`query($s:String){ Media(search:$s, type:ANIME){ ${FIELDS} } }`, { s: a.title });
      await db.query("update anime set poster_url=$1 where id=$2", [Media.coverImage.large, a.id]);
      console.log("cover:", a.title, "->", Media.title.english || Media.title.romaji);
    } catch (e) { console.log("skipped:", a.title, "-", e.message); }
    await sleep(800); // stay under AniList's rate limit
  }
}

const norm = (x) => String(x || "").toLowerCase().replace(/[^a-z0-9]/g, "");
async function save(m) {
  const title = m.title.english || m.title.romaji;
  if (!m.id || !title) return false;
  const names = [norm(m.title.english), norm(m.title.romaji)].filter(Boolean);
  // A title we already have (matched by name) gets its details filled in instead of being added twice.
  const up = await db.query(
    `update anime set alt_title=coalesce(alt_title,$1), popularity=coalesce(popularity,$2), poster_url=coalesce(poster_url,$3)
     where id=$4 or regexp_replace(lower(title),'[^a-z0-9]','','g') = any($5::text[])`,
    [m.title.romaji, m.popularity, m.coverImage.large, m.id, names]);
  if (up.rowCount) return false;
  await db.query(
    "insert into anime(id,title,alt_title,year,episodes,genres,synopsis,poster_url,popularity) values($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict (id) do nothing",
    [m.id, title, m.title.romaji, m.seasonYear, m.episodes || 1, m.genres, clean(m.description), m.coverImage.large, m.popularity]);
  return true;
}

// Imports titles from most to least popular, 50 per request. n is a number, or Infinity for the whole catalog.
async function top(n) {
  let added = 0, finished = true;
  await db.query("create table if not exists app_meta (key text primary key, value text)");
  for (let page = 1; (page - 1) * 50 < n; page++) {
    const { Page } = await gql(`query($p:Int){ Page(page:$p, perPage:50){ pageInfo{ hasNextPage } media(type:ANIME, isAdult:false, sort:POPULARITY_DESC){ ${FIELDS} } } }`, { p: page });
    for (const m of Page.media) if (await save(m)) added++;
    console.log("page", page, "done, added so far:", added);
    if (!Page.pageInfo.hasNextPage) break;
    await sleep(1200); // stay under AniList's rate limit
  }
  if (n === Infinity) await db.query("insert into app_meta(key,value) values('catalog_full','1') on conflict (key) do nothing");
  console.log("Import finished. Added", added, "titles.");
}

(async () => {
  const [mode, arg] = process.argv.slice(2);
  if (mode === "covers") await covers();
  else if (mode === "top") await top(arg === "all" ? Infinity : Math.min(+arg || 1000, 100000));
  else console.log("Usage: node import-anilist.js covers | top <n>");
  await db.end();
})().catch((e) => { console.error(e.message); process.exit(1); });
