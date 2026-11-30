// Adds real cover art (and optionally more titles) from AniList.
//   DATABASE_URL=... node scripts/import-anilist.js covers     fill poster_url for titles already in your database
//   DATABASE_URL=... node scripts/import-anilist.js top 50     import the 50 most popular titles (max 50 per run)
// Needs Node 18+ and network access. Cover images stay hosted by AniList; the database stores only their URLs.
const { Pool } = require("pg");
const db = new Pool({ connectionString: process.env.DATABASE_URL });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FIELDS = "id title { romaji english } seasonYear episodes genres description(asHtml: false) coverImage { large }";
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

async function top(n) {
  const { Page } = await gql(`query($n:Int){ Page(perPage:$n){ media(type:ANIME, sort:POPULARITY_DESC){ ${FIELDS} } } }`, { n });
  for (const m of Page.media) {
    const r = await db.query(
      `insert into anime(id,title,year,episodes,genres,synopsis,poster_url) values($1,$2,$3,$4,$5,$6,$7)
       on conflict (id) do nothing`,
      [m.id, m.title.english || m.title.romaji, m.seasonYear, m.episodes || 1, m.genres, clean(m.description), m.coverImage.large]);
    console.log(r.rowCount ? "added:" : "kept existing id:", m.id, m.title.english || m.title.romaji);
  }
}

(async () => {
  const [mode, arg] = process.argv.slice(2);
  if (mode === "covers") await covers();
  else if (mode === "top") await top(Math.min(+arg || 50, 50));
  else console.log("Usage: node scripts/import-anilist.js covers | top <n>");
  await db.end();
})().catch((e) => { console.error(e.message); process.exit(1); });
