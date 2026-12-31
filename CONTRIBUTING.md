# Contributing to gh-why

Thanks for wanting to help improve `gh-why`.

## Setup

```bash
git clone https://github.com/Vansh-Pathak-24/gh-why.git
cd gh-why
npm install
npm test
```

## Good places to contribute

- New error pattern matchers in `src/log-analyzer.ts` (with a fixture test in `tests/log-analyzer.test.ts`).
- More setup actions in `src/workflow.ts` (for example Ruby, PHP, .NET, Deno).
- Edge cases in matrix job name matching or shell quoting.

## Submitting a PR

1. Create a branch from `main`.
2. Keep changes focused and add unit tests for new behavior.
3. Run:
   ```bash
   npm run typecheck && npm test && npm run build
   ```
4. Open a pull request explaining what broke or what you added and how you tested it.
