const userAgent = process.env.npm_config_user_agent ?? '';

if (!/^pnpm\/\d/.test(userAgent)) {
  console.error('This project uses pnpm. Run "corepack enable" and then "pnpm install".');
  process.exitCode = 1;
}
