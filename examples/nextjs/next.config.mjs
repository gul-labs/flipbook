/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ['@gullabs/react-flipbook', '@gullabs/flipbook-core'],
  // Quality lives at the monorepo root (eslint.config.mjs + pnpm lint).
  typescript: {
    // Root quality:ci already typechecks; keep Next's own pass as a double-check.
    ignoreBuildErrors: false,
  },
  // Next 16.5 writes managed blocks into examples/nextjs/AGENTS.md on
  // `next dev` (and upgrade reminders on dev/build) unless these are off. The
  // repo's agent instructions live in the root AGENTS.md; an untracked file
  // appearing after every dev run is noise, and its contents are Next's, not
  // this project's.
  agentRules: false,
  experimental: {
    agentUpgrade: false,
  },
};

export default nextConfig;
