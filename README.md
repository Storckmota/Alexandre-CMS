# Aringleb CMS

Sanity Studio, content model and editorial automation for **aringleb.com**.

## Two projects, one content lake

```
Aringleb CMS/          Aringleb/
  this project           the public site (approved, do not disturb)
      │                       ▲
      │ writes                │ reads
      ▼                       │
        Sanity Content Lake
```

The two projects never touch each other's files. They meet in the Content Lake:
this project writes content, the site reads it. Nothing here generates, edits or
deletes anything inside the site project — no build step, no script, no path.

The site's read layer does not exist yet and will be built inside the site
project, in a separate, deliberately small pass.

## What is here

```
sanity.config.ts        Studio config: schema, structure, editorial guardrails
sanity.cli.ts           CLI config; ids come from the environment, not from git
schemaTypes/
  article.ts            the editorial document
  socialPost.ts         one post mirrored from a social platform
  index.ts
src/
  studio/
    structure.ts        what the editor sees: Content > Articles / Social Media
    schema-ownership.test.mjs
  social/               the sync core — pure, tested, no network
    field-ownership.mjs which fields belong to the sync, which to a human
    ids.mjs             deterministic document ids
    normalize.mjs       platform payload -> our shape
    queries.mjs         the read that actually returns drafts
    sync-plan.mjs       decides what a sync would write, as data
    run.mjs             the run, with every side effect injected
    fixtures.mjs        test payloads
    *.test.mjs
scripts/
  check-studio-env.mjs  fails early and explains, instead of building a blank Studio
  sync-social.mjs       sync entry point — reports that Meta is not wired yet
  env-example.test.mjs  fails if a real value ever lands in the committed template
.github/workflows/
  social-sync.yml       manual only; no cron until the integration works
```

## Running it

```bash
npm install

npm run dev              # Studio at http://localhost:3333
npm run build            # bundle the Studio
npm run validate:schema  # check the schema types
```

`dev`, `build` and `deploy` need `SANITY_STUDIO_PROJECT_ID`. Until a Sanity
project exists they stop with instructions rather than starting something
broken — see **Pending** below.

```bash
npm test        # the social core, the schema guard and the env template
npm run typecheck
npm run check   # both
```

Tests never contact Sanity or Meta. They run with no credentials, offline.

## Environment variables

Copy `.env.example` to `.env`. Two kinds live there, and the difference matters:

**Public — `SANITY_STUDIO_*`**
Compiled into the Studio bundle and readable by anyone who opens it. A project
id and a dataset name are public identifiers by design. The build prints which
variables it inlined; read that list.

| Variable | Meaning |
|---|---|
| `SANITY_STUDIO_PROJECT_ID` | Sanity project. Required. |
| `SANITY_STUDIO_DATASET` | Dataset the Studio edits. Defaults to `production`. |
| `SANITY_STUDIO_ENABLE_VISION` | `true` adds the GROQ playground. Useful while wiring the site; leave unset for the editor. |

**Secret — everything else**
Read only by Node scripts and by GitHub Actions. Never bundled, never sent to a
browser. In CI they are GitHub Actions Secrets; locally they live in `.env`,
which is git-ignored.

| Variable | Used by |
|---|---|
| `SANITY_PROJECT_ID`, `SANITY_DATASET` | scripts running outside the Studio |
| `SANITY_WRITE_TOKEN` | the future sync and the one-off seed |
| `IG_ACCESS_TOKEN`, `IG_USER_ID` | the future Instagram client — not issued yet |
| `VERCEL_DEPLOY_HOOK` | triggering a site build; a secret, since anyone holding it can start one |

**Never give a token a public prefix.** `SANITY_STUDIO_*` here, and `VITE_*` in
the site project next door, are both inlined into a public bundle.

## Machine fields and editorial fields

A `socialPost` has two owners, and the split is enforced in code rather than by
convention.

| Machine — written by the sync | Editorial — written by a human |
|---|---|
| `platform`, `externalId` (identity, set once) | `title` |
| `mediaType`, `caption`, `permalink`, `publishedAt` | `subtitle` |
| `cover` (uploaded once; platform media never changes) | `featured` |
| | `archived` |

- Machine fields are `readOnly` in the Studio, so nobody spends effort on a
  value the next sync overwrites.
- A sync patch is assembled from an allow-list and checked again before it is
  returned, so it cannot contain an editorial field even if one is smuggled
  into an API payload. `src/social/field-ownership.mjs` is the single source of
  truth; `src/studio/schema-ownership.test.mjs` fails if the schema and that
  file ever disagree.
- **`archived` is manual.** A post missing from a partial API response is not
  evidence that it was deleted, so the sync never infers removal. Real deletion
  detection needs either a full paginated comparison or a per-post lookup, and
  is deliberately out of scope for now.
- Nothing unchanged is written. No revision, no deploy.
- Covers are copied into Sanity because platform CDN links are signed and
  expire. Videos are never copied; the post stays on the platform and the card
  links to it.

### Drafts

Social posts use the normal edit → draft → **Publish** flow, exactly like an
article. Curation is editorial work and deserves the same review step.

That flow has a trap. A draft holds a copy of the *whole* document, machine
fields included, frozen at the moment it was opened. Left alone, publishing it
weeks later would quietly roll `caption`, `permalink`, `mediaType`,
`publishedAt` and `cover` back to what they were then.

So the sync keeps the draft current: when `drafts.social.instagram.<id>` exists,
it receives the machine-field patch alongside the published document. Its diff
is computed against the draft's own values rather than reusing the published
patch — identical in the ordinary case, and different in the one that matters,
where the published document is already current while the draft is not.

Editorial fields are never written, on either document. The draft is where the
editor's work lives, so it is the last place that may be overwritten.

**The read is part of the protection.** A Sanity client does not return drafts
by default, and neither `perspective: 'published'` nor `perspective: 'drafts'`
lists them as documents of their own — only `'raw'` does. Measured against the
live API, everything else returns published documents alone, which would leave
the reconciliation compiling, passing its tests, and doing nothing. The query
and the client options that actually work live in `src/social/queries.mjs`, with
a regression test next to them. Use those; do not hand-roll the read.

### Why social posts cannot be created by hand

The document id is derived from the platform id (`social.instagram.<externalId>`),
which is what makes deduplication structural. A hand-made document would have no
platform id, and a duplicate would produce two documents for one post. The
create template and the duplicate action are therefore removed for that type.

## Articles

Normal draft → **Publish**. The site build reads published documents only.

Slugs are unique: Sanity's slug type validates that no other document already
uses the value, which is what stops two articles from claiming one URL. It is
the default behaviour and is not configured here — do not "add" it.

The body offers only the blocks the site can render: paragraph, heading,
subheading, quote, bulleted and numbered lists, bold, italic, link, image.
Images require alternative text, in the body and on the cover. Anything beyond
that list needs a design decision in the site project first.

`category` is a small provisional list (`market`, `hospitality`, `investment`,
`notes`) stored as stable slugs, so renaming a label never rewrites content.
Edit `CATEGORIES` in `schemaTypes/article.ts` to change it. The public name of
the editorial area — Insights, Journal, Perspective or something else — is not
decided and is deliberately not encoded anywhere in this project.

## Meta integration

**Not implemented.** No Meta app, no OAuth, no token, and no credential stored
anywhere in this repository.

What exists is the part that does not depend on the answer: normalization, the
deterministic id, field ownership and the whole decision flow are written and
tested. `runInstagramSync()` takes every side effect as an injected function,
so there is no HTTP code in it at all — a test asserts that.

It is blocked on facts nobody has checked yet:

- is the account a professional (Business or Creator) account?
- is a Facebook Page linked to it?
- does a Meta Business portfolio exist?
- therefore **Instagram API with Instagram Login** (no Page required, host
  `graph.instagram.com`, scope `instagram_business_basic`, 60-day token that
  must be refreshed) or **Instagram API with Facebook Login for Business**
  (Page required, allows a longer-lived System User token — longer-lived, but
  still revocable)?

Answering that decides how the token is stored and renewed, so writing the
client first would mean writing it twice.

`npm run sync:social` reports the blocked state and exits cleanly. The workflow
is `workflow_dispatch` only — there is no cron, because a scheduled job that
fails every six hours teaches everyone to ignore a red Actions tab before the
sync can fail for a real reason.

## The Sanity project

| | |
|---|---|
| Organization | Alexander Ringleb (`o1au82ke3`) |
| Project | Alexander Ringleb (`jzyfrwem`) |
| Dataset | `production`, public |
| Plan | Free — no paid plan selected, no payment method on file |

The project id and dataset name are public identifiers, not secrets; they live
in `.env` so the configuration stays environmental, and `.env` is git-ignored.

A new Sanity project starts with a temporary trial of paid features. Nothing
here is built on them, and the Studio features this site does not use are
switched off in `sanity.config.ts`, so the Studio will not change shape for
Alexander when the trial ends.

## The hosted Studio

**https://aringleb-cms.sanity.studio** — where Alexander works. It is behind
Sanity's own login; invite him from the project's members page and he needs no
account here, no VS Code and no terminal.

`npm run deploy` updates it. The application id is pinned in `sanity.cli.ts`,
so a deploy updates this Studio rather than quietly publishing a second one at
another address.

## Pending — needs a human

1. **Open the hosted Studio once and log in**, to confirm the editor experience
   from a real browser session. Everything else was verified headlessly, but an
   authenticated Studio session cannot be.
2. **Invite Alexander** to the project when he should have access.
3. **Answer the Meta questions above**, before any sync code is written.

Everything else in this project runs today.
