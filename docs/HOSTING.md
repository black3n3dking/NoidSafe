# Hosting NoidSafe

NoidSafe runs as a Cloudflare Worker or on a server. Both serve the app, pass questions on to Parano1d nodes, and store the encrypted lists. Neither ever holds a key.

## Cloudflare

The Worker in [`hosting/cloudflare`](../hosting/cloudflare) is the whole website. Devices do the proving themselves, which takes a second or two on a computer.

1. Use an account with the Workers Paid plan. Checking a signed card takes more computing time than the free plan allows.
2. Create an R2 bucket and leave public access off.
3. In [`wrangler.toml`](../wrangler.toml), set the name of the Worker, its addresses under `routes`, and the bucket.
4. Connect the repository in Cloudflare, with the build command `npm --prefix app test` and the deploy command `npx wrangler@4.177.0 deploy`. Every push to the main branch then updates the site.
5. Turn on “Always Use HTTPS” for the domain, and set a spending alert.

Every deployment sets the addresses of the Worker to exactly those in `wrangler.toml`. An address that was only added in the dashboard is removed again.

The Cloudflare build runs the tests that need no Rust. To run the Worker locally:

```sh
npx wrangler@4.177.0 dev --var HTTPS:off
```

## A server of your own

This setup also runs a Parano1d node. It needs about 4 GB of memory and 10 GB of disk.

1. Put the official Linux node, with its checksum verified, in `hosting/node/`.
2. Start it:

   ```sh
   DOMAIN=safe.example.org docker compose -f hosting/compose.yml up -d
   ```

Back up the `lists` volume. Behind Cloudflare, set `TRUSTED_PROXIES` as described in the [`Caddyfile`](../hosting/Caddyfile).

## Check a live site

This compares every file of a site with this source. Run it regularly, from another computer than the server.

```sh
node hosting/verify-site.mjs https://safe.example.org
```
