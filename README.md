# AniGrade: full-stack version

One Node server serves both the API and the web app (`public/index.html`).

## Put it online (easiest way: Render)
1. Put this folder in a GitHub repository (github.com > New repository > upload the files; keep `render.yaml` and `package.json` at the top level).
2. On render.com, sign up with GitHub, choose **New > Blueprint**, and pick that repository. Render reads `render.yaml`, creates the database and the web app, and fills in `DATABASE_URL` and `JWT_SECRET` for you.
3. Click **Apply**. The first start builds everything: it creates the tables, adds the starter titles and pulls cover art from AniList (a few minutes). Then open the address Render gives you.
4. Payments are optional. Until you add `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` (Service > Environment), the shop shows items and checkout says payments are not set up yet. The Stripe steps are below.
Free plan limits: the app sleeps after 15 minutes without visitors (the next visit takes about a minute to wake it) and the free database expires after 30 days. Move both to a paid plan before real users sign up, or their accounts will be lost. See https://render.com/docs/free.

## Run it on your own computer
1. Create a Postgres database (Neon, Supabase, Railway, or local) and run `schema.sql`, then `seed.sql`.
2. `npm init -y && npm i express pg bcryptjs jsonwebtoken express-rate-limit stripe`
3. Set `DATABASE_URL`, `JWT_SECRET`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` and `PUBLIC_URL` (for example http://localhost:3000), then run `node server.js`.
4. Add cover art: `DATABASE_URL=... node scripts/import-anilist.js covers` (add `top 50` to import popular titles too). Needs Node 18+.
5. Open http://localhost:3000, create an account, and rate something.

## How the page talks to the server
`public/index.html` is the prototype with its local storage replaced by an API layer. After sign-in it loads
your saved data from `GET /me`, the catalog from `GET /anime`, and the feed from `GET /feed`. Each change you
make is compared with the last saved copy and sent about 0.7 seconds later (progress first, then ratings,
watchlist, follows and episode reviews). Likes stay in the browser only.

## What other people can see
Any signed-in user can open another user's profile (`GET /users/:id`): bio, favorites, scores, watch progress and written reviews. Nothing else (no password hash, no purchases). If you want private profiles later, add a flag on `users` and check it in that route.

## Rules the server enforces
- The overall rating (`PUT /ratings/:animeId`) is rejected until progress covers every episode.
- An episode rating needs a score, a review, or both, and can be flagged `spoiler`. Use DELETE to clear it.

## Endpoints
POST /auth/signup, POST /auth/login, GET /me, PUT /me/profile, GET /users/:id, GET /anime?q=, PUT|DELETE /ratings/:animeId,
PUT|DELETE /ratings/:animeId/episodes/:ep, GET /anime/:animeId/episodes, GET /anime/:animeId/episodes/:ep/reviews,
PUT /progress/:animeId, PUT|DELETE /watchlist/:animeId, PUT|DELETE /follow/:userId, GET /users/:id/followers, GET /users/:id/following,
PUT /me/equip, GET /shop, POST /shop/checkout, POST /stripe/webhook, GET /feed?following=1, GET /trending. Send `Authorization: Bearer <token>` on protected routes.

## Shop and payments (Stripe)
Prices live in `catalog.js` (in cents); the look of each item lives in the `SHOP` list in `public/index.html`. Keep the ids in sync.
1. Create a Stripe account and use test mode first. Copy the secret key (`sk_test_...`) into `STRIPE_SECRET_KEY`.
2. Locally, run `stripe listen --forward-to localhost:3000/stripe/webhook` (Stripe CLI). It prints a signing secret (`whsec_...`) for `STRIPE_WEBHOOK_SECRET`.
3. In production, add a webhook endpoint at `https://your-domain/stripe/webhook` for `checkout.session.completed` and `checkout.session.async_payment_succeeded`, and use its signing secret.
4. Buy something with the test card 4242 4242 4242 4242. The webhook, not the browser, unlocks the item, so purchases can't be faked from the page.

## Profile pictures
Each person picks one profile picture from the shop: an original **emblem** (six free, six at $0.99, or the Emblem pack at $3.99) or one of four glyphs (star, spark, moon, bloom, $0.99). Players can't upload their own images, so there is nothing to moderate.
Emblems are generic on purpose (a cat, a wolf, a lantern...), plus the four glyph icons (star, spark, moon, bloom) that used to be a separate slot. Pictures of specific anime characters belong to their studios and publishers, so they aren't included and shouldn't be sold without a licence.
Free items have `cents: 0` in `catalog.js`: anyone can equip them, and checkout refuses to sell them.

## Upgrading an existing database
Run each migration you haven't applied yet: `migrations/001-profile.sql` (profiles), `migrations/002-shop.sql` (shop) and `migrations/003-avatars.sql` (profile pictures).

## Before launch
Review Stripe's rules for selling digital goods, sales tax and refunds in your country. Serve over HTTPS, add email verification and password reset, and move the token from localStorage to an
httpOnly cookie if you want stronger protection against script injection. Cover images load straight from AniList's servers, so check AniList's terms
before launching publicly. Titles without a cover keep their gradient poster.
