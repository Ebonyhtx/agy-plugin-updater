# Contributing

Contributions are welcome!

## Local Setup

```bash
npm ci
npm run typecheck
npm run test
```

## Validating as an Antigravity Plugin

```bash
agy plugin validate --strict .
```

## Pull Request Guidelines

- Keep `dist/mcp-server.mjs` and `dist/app.html` updated by running `npm run build` whenever `src/` changes.
- Do not include machine-specific paths, usernames, personal emails, proxy ports, or log files in source or fixtures.
- Ensure `scripts/update-plugins.ps1` and `install.ps1` remain compatible with Windows PowerShell 5.1 (UTF-8 with BOM) and PowerShell 7+.
