#!/usr/bin/env node
/**
 * Fail early, and say what to do about it.
 *
 * `sanity build` happily bundles a Studio whose configuration will throw the
 * moment a browser loads it, because the config is evaluated at runtime rather
 * than at build time. A build that "succeeds" and then serves a blank page is
 * a bad signal, so this runs first and turns a missing project id into an
 * actionable message instead.
 */

const PROJECT_ID = 'SANITY_STUDIO_PROJECT_ID'

// The Sanity CLI loads .env for itself, but this check runs before it as a
// plain Node process and would otherwise report a missing project id on a
// perfectly configured machine.
try {
  process.loadEnvFile()
} catch {
  // No .env on disk: the variables may still come from the real environment,
  // and if they do not, the message below is exactly the right answer.
}

if (!process.env[PROJECT_ID]) {
  console.error(`
${PROJECT_ID} is not set.

The Studio cannot start or build without it. This is expected until a Sanity
project exists — creating one requires an interactive login:

  1. npx sanity login
  2. npx sanity init --create-project "Alexander Ringleb" --dataset production
     (decline the offer to write the id into sanity.cli.ts)
  3. cp .env.example .env  and fill in ${PROJECT_ID}

The project id and the dataset name are public identifiers, not secrets.
`)
  process.exit(1)
}

console.log(
  `Studio environment OK — project ${process.env[PROJECT_ID]}, dataset ${
    process.env.SANITY_STUDIO_DATASET || 'production'
  }`,
)
