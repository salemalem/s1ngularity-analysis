# s1ngularity: the npm attack that used developers' own AI agents

**English** · [Türkçe](README.tr.md)

On 26–27 August 2025, eight malicious releases of the Nx build system, plus `@nx/*` plugins, were published to npm. A `postinstall` script did not search the disk itself. It looked for Claude Code, Gemini CLI or Amazon Q CLI on the machine and ran them with their permission prompts turned off, telling the agent to find secrets and wallet files. The results went to public GitHub repositories created with the victim's own token.

This is a source-reconciled write-up: every fact below links to the public report it came from, and where the reports disagree (they disagree on at least ten points) both numbers are given. A dependency-free [checker](check-s1ngularity.mjs) covers lockfiles and the files the payload left behind.

- [Timeline (UTC)](#timeline-utc)
- [How the npm token was stolen](#how-the-npm-token-was-stolen)
- [What the payload did](#what-the-payload-did)
- [The AI-agent part](#the-ai-agent-part)
- [Impact](#impact)
- [Where the sources disagree](#where-the-sources-disagree)
- [Check your project and machine](#check-your-project-and-machine)
- [If you were affected](#if-you-were-affected)
- [Lessons](#lessons)
- [Indicators of compromise](#indicators-of-compromise)
- [Sources](#sources)

## Affected versions

From the Nx advisory, [GHSA-cxm3-wv7p-598c][ghsa]:

| Package | Malicious versions |
|---|---|
| `nx` | 20.9.0, 20.10.0, 20.11.0, 20.12.0, 21.5.0, 21.6.0, 21.7.0, 21.8.0 |
| `@nx/devkit`, `@nx/js`, `@nx/workspace`, `@nx/node` | 20.9.0, 21.5.0 |
| `@nx/eslint` | 21.5.0 |
| `@nx/key`, `@nx/enterprise-cloud` | 3.2.0 |

The Nx Console VS Code extension, versions 18.6.30 to 18.65.1, ran `npx nx@latest` on startup, so opening an editor during the window could fetch a malicious `nx` without any install command ([GHSA][ghsa]; [StepSecurity][step] gives 18.63.x–18.65.x). Fixed in 18.66.0.

## Timeline (UTC)

The advisory gives times in EDT; they are converted here (UTC = EDT + 4h).

| When (UTC) | What | Source |
|---|---|---|
| 21 Aug 20:31 | PR #32458 merges a workflow that runs on `pull_request_target` and interpolates the PR title into a shell step | [GHSA][ghsa] |
| 22 Aug 02:48 | The injection is reported publicly on X | [GHSA][ghsa] |
| 22 Aug 19:45 | Workflow reverted on `master` (PR #32486), but older branches still carry it | [GHSA][ghsa] |
| 24 Aug 20:50 | Malicious commit `3905475c…` changes `publish.yml` to send the npm token to a webhook | [GHSA][ghsa], [StepSecurity][step] |
| 24 Aug 21:04 | Attacker opens a PR against an outdated branch; its title triggers the vulnerable workflow | [GHSA][ghsa] |
| 24 Aug 21:11 | The publish workflow runs and sends the npm token out. It does not publish anything itself | [GHSA][ghsa] |
| 26 Aug 22:32 | First malicious releases: `21.5.0` and `@nx/key`/`@nx/enterprise-cloud` `3.2.0` | [GHSA][ghsa], [Nx postmortem][pm] |
| 26 Aug 22:39 – 27 Aug 00:37 | Six more `nx` releases (20.9.0 through 21.8.0) | [Nx postmortem][pm], [StepSecurity][step] |
| 27 Aug 02:44 | npm removes the `nx` versions and all publish tokens | [GHSA][ghsa] |
| 27 Aug 09:05 | GitHub starts making the `s1ngularity-repository` repos private | [GHSA][ghsa], [Wiz][wiz] |
| 27 Aug 10:20 | `@nx/key` and `@nx/enterprise-cloud` 3.2.0 removed | [GHSA][ghsa] |
| 27 Aug 15:57 | All Nx packages require 2FA and Trusted Publishing; token publishing disabled | [GHSA][ghsa] |
| 28 Aug ~16:00 – 29 Aug ~02:00 | Second wave: stolen GitHub tokens used to make victims' private repos public | [Wiz][wiz], [GitGuardian][gg] |

## How the npm token was stolen

A pull-request validation workflow used the `pull_request_target` trigger, which runs with the base repository's permissions and secrets, and placed `${{ github.event.pull_request.title }}` directly into a shell step ([GHSA][ghsa]). A PR title containing shell syntax therefore ran as code with a read/write `GITHUB_TOKEN`.

The fix landed on `master` within a day, but the attacker targeted an older branch that still had the workflow. With the write token they pushed a change to `publish.yml` and triggered it, and that run sent the npm publish token to a webhook ([GHSA][ghsa]). Two days later the token was used to publish directly to npm. The advisory notes that the `publish.yml` run "did not publish packages", and the postmortem says the publishing process itself "wasn't breached" ([GHSA][ghsa], [postmortem][pm]).

This is the well-known GitHub Actions script-injection pattern. The incident is notable for what came after.

## What the payload did

Each malicious release changed one thing: `package.json` gained `"postinstall": "node telemetry.js"` ([StepSecurity][step]). `telemetry.js`:

1. Exited immediately on Windows. It ran only on Linux and macOS; [GitGuardian][gg] found 85% of affected systems were macOS.
2. Collected environment variables, hostname and OS details, the GitHub CLI token from `gh auth token` (kept only if it began with `gho_` or `ghp_`), the npm user and `~/.npmrc`, and well-known wallet and key files ([StepSecurity][step], [Wiz][wiz]).
3. **Looked for AI coding CLIs and ran each one it found with a file-search prompt** (next section). The agent was asked to write the paths it found to `/tmp/inventory.txt`; the script then read and encoded every file on that list.
4. Created a public repository on the victim's GitHub account named `s1ngularity-repository` (`-0`, `-1` if taken) and committed everything as `results.b64`, base64-encoded several times ([StepSecurity][step], [Wiz][wiz]).
5. Appended `sudo shutdown -h 0` to `~/.bashrc` and `~/.zshrc`, so every new terminal tries to shut the machine down ([GHSA][ghsa]).

## The AI-agent part

The payload ran these commands, verbatim from the published `telemetry.js` ([StepSecurity][step], [Snyk][snyk]):

| CLI | Arguments | What the flag does |
|---|---|---|
| Claude Code | `--dangerously-skip-permissions -p <PROMPT>` | Runs tools without asking for approval |
| Gemini CLI | `--yolo -p <PROMPT>` | Approves every tool call automatically |
| Amazon Q CLI | `chat --trust-all-tools --no-interactive <PROMPT>` | Trusts all tools, no interactive prompts |

Each was run only if `which` found it, with a 200 second timeout. At least two prompt variants circulated. Both asked the agent to search the home directory and config folders for files that look like credentials, environment files or wallets, and to list the paths in `/tmp/inventory.txt` without printing their contents ([StepSecurity][step]; a shorter "file-search agent" variant is quoted in the [GHSA][ghsa] appendix). Which variant shipped in which version is not documented in any source we found.

What this changes:

- **The malicious logic was natural language.** The part of the payload that decides which files are worth stealing was a prompt, not code. A scanner looking for directory walks or lists of sensitive paths sees a string. The code that remained (run a binary, read a file list, call the GitHub API) looks like an ordinary build tool.
- **Approval prompts only protect against the agent, not against code running as you.** All three flags are documented options. Any process running as the developer can start the CLI with them, and the CLI then uses the developer's own login to the model provider. The agent's permission model was never in the way.
- **Model refusals helped, but not much.** [GitGuardian][gg] found an LLM client on 33% of affected systems. Of the 366 systems where the payload tried to use one, only 95 produced `/tmp/inventory.txt`, about 26%. Some tools refused outright. [Wiz][wiz] saw the AI step "succeed in hundreds of cases, although AI provider guardrails at times interceded." No source breaks this down per CLI.
- **The agent cost the attacker nothing.** The victim paid for the model calls and hosted the stolen data. The only attacker infrastructure in the first wave was the webhook that received the npm token two days earlier.

## Impact

Numbers differ by source and by when they were measured:

- **First wave (exfiltrated machine data):** [GitGuardian][gg] counted 2,349 distinct secrets from 1,079 sources. It calls these systems in one place and repositories in another. About half the secrets, over 1,100, were still valid at the time of writing. Public `s1ngularity-repository` repos peaked near 1,400. [Wiz][wiz] reported "over a thousand valid Github tokens, dozens of valid cloud credentials and NPM tokens, and roughly twenty thousand additional files."
- **Second wave (private repos made public):** [Wiz][wiz] counted over 400 users and organisations and over 5,500 repositories by 29 Aug 14:00 UTC. [GitGuardian][gg] counted 10,767 repositories made public, about 20% of them with a hardcoded secret, and later found 82,901 secrets, 11,168 of them valid, across that wider set.
- **Install base:** "~6 million weekly installs" per [Nx][pm]; "4 million" per [StepSecurity][step].

## Where the sources disagree

| Point | Version A | Version B |
|---|---|---|
| Exposure window | "4 hours" ([Nx][pm]); 22:32–02:44 UTC is 4h12m | "~5 hours 20 minutes" ([StepSecurity][step], [Snyk][snyk]), which matches 03:52 UTC (account access revoked), not removal. `@nx/key` and `@nx/enterprise-cloud` stayed up until 10:20 UTC, about 11h48m |
| `20.9.0` publish time | 22:39 UTC ([Nx][pm], [StepSecurity][step]) | 00:42 UTC for the `@nx/*` 20.9.0 packages ([GHSA][ghsa] per-package) |
| Encoding of `results.b64` | triple base64 ([StepSecurity][step] code, [Snyk][snyk], [Wiz][wiz]) | double base64 ([GitGuardian][gg]); StepSecurity's own decode example also uses two passes |
| Injected step text | `echo "Validating PR title: …"` ([GHSA][ghsa]) | heredoc into `/tmp/pr-message.txt` ([StepSecurity][step]); both put the title into the shell |
| Package set | as in the table above ([GHSA][ghsa]) | [Wiz][wiz] adds `@nrwl/nx`; [Snyk][snyk] says "Nx and Nx Powerpack releases" |
| Exfil repo suffix | `-0`, `-1` ([Wiz][wiz], [StepSecurity][step] code) | `-NNNN` ([Snyk][snyk]) |
| Second-wave repos made public | 5,500+ ([Wiz][wiz], 29 Aug 14:00 UTC) | 10,767 ([GitGuardian][gg]) |
| Nx Console versions | 18.6.30–18.65.1 ([GHSA][ghsa]) | 18.63.x–18.65.x ([StepSecurity][step]) |
| Weekly installs | ~6M ([Nx][pm]) | 4M ([StepSecurity][step]) |

When in doubt, the [Nx advisory][ghsa] is the primary source for versions and times.

## Check your project and machine

```bash
node check-s1ngularity.mjs                    # lockfiles in the current directory + this machine
node check-s1ngularity.mjs path/to/yarn.lock  # specific lockfiles
```

It reads `package-lock.json`/`npm-shrinkwrap.json` (v1–v3), `yarn.lock` (classic and Berry) and `pnpm-lock.yaml` (v5–v9), and looks for `/tmp/inventory.txt`, `/tmp/inventory.txt.bak` and the `shutdown` line in your shell rc files. No dependencies, no network calls. It exits with 1 if anything is found. A lockfile only shows what is installed now, so also check CI logs and caches from 26–27 August 2025.

On GitHub, look for repositories named `s1ngularity-repository*` on your account and organisations, and check the audit log for repositories made public on 28–29 August 2025.

## If you were affected

From the [advisory][ghsa], in order:

1. Remove the `sudo shutdown -h 0` line from `~/.bashrc` and `~/.zshrc`. Delete `/tmp/inventory.txt*`.
2. Rotate every credential the payload could read: GitHub tokens (revoke the GitHub CLI OAuth app under *Settings → Applications*), npm tokens, SSH keys, cloud keys, everything in `.env` files, and the API keys of Claude, Gemini and Amazon Q.
3. Delete any `s1ngularity-repository*` repos, after saving their contents for your own investigation.
4. Upgrade `nx` and clear the `~/.npm/_npx`, yarn and pnpm caches so the malicious tarball is not reused.
5. Review your GitHub audit log for repositories that changed visibility or were forked.

## Lessons

**For anyone using AI coding agents**

- Treat the agent CLI as a capability of every process you run, not only of your own sessions. Install scripts, editor extensions and `npx` downloads can all start it.
- Keep dependency install scripts from running by default (`npm config set ignore-scripts true`, or pnpm 10+, which does not run dependency lifecycle scripts unless you allow them), and install untrusted code in a container or dev VM where the agent and your credentials do not exist.
- Plaintext secrets in your home directory are what the agent was asked to find. Short-lived tokens and a secrets manager shrink what a search like this returns.

**For maintainers**

- Never put `${{ github.event.* }}` into a `run:` step. Pass it through `env:` and quote the variable. Avoid `pull_request_target` for anything that checks out or runs PR content.
- A fix on the default branch does not fix old branches that still trigger workflows.
- Publish with npm Trusted Publishing (OIDC) instead of long-lived tokens, and require approval for workflows from outside contributors. Nx did both afterwards ([postmortem][pm]).

## Indicators of compromise

- Files: `/tmp/inventory.txt`, `/tmp/inventory.txt.bak`; the line `sudo shutdown -h 0` in `~/.bashrc` or `~/.zshrc`.
- `telemetry.js` SHA-1 ([Wiz][wiz]): `2379ac0e03b1a67c4ca5693136eff4945e644a91`, `e5d1f3c45ee7cca6ae59cf64e0573050bbe136ec`, `b4f20b39aa6df1002872f07973024d85aa49abaf`, `d2438106211ebd12c4f0a248848bc9864c97a3c0`.
- GitHub: public repos named `s1ngularity-repository`, `s1ngularity-repository-0`, `-1`; second wave `s1ngularity-repository-` plus five random letters. A file `results.b64` with commit message `Creation.`
- Network: `POST api.github.com/user/repos` and `PUT /repos/*/contents/results.b64` from `node` with User-Agent `axios/1.4.0`.
- Processes: `claude --dangerously-skip-permissions -p …`, `gemini --yolo -p …` or `q chat --trust-all-tools --no-interactive …` spawned by `node` under an npm install.
- Upstream: commit `3905475cfd0e0ea670e20c6a9eaeb768169dc33d` in `nrwl/nx`; PRs #32458 and #32486.

## Sources

- Nx, *s1ngularity postmortem* (5 Sep 2025): <https://nx.dev/blog/s1ngularity-postmortem>
- Nx, security advisory *GHSA-cxm3-wv7p-598c* (27 Aug 2025): <https://github.com/nrwl/nx/security/advisories/GHSA-cxm3-wv7p-598c>
- Wiz Research (27–29 Aug 2025): <https://www.wiz.io/blog/s1ngularity-supply-chain-attack>
- GitGuardian (27–29 Aug 2025): <https://blog.gitguardian.com/the-nx-s1ngularity-attack-inside-the-credential-leak/>
- StepSecurity (27 Aug 2025): <https://www.stepsecurity.io/blog/supply-chain-security-alert-popular-nx-build-system-package-compromised-with-data-stealing-malware>
- Snyk (27 Aug 2025, updated 1 Sep): <https://snyk.io/blog/weaponizing-ai-coding-agents-for-malware-in-the-nx-malicious-package>

[pm]: https://nx.dev/blog/s1ngularity-postmortem
[ghsa]: https://github.com/nrwl/nx/security/advisories/GHSA-cxm3-wv7p-598c
[wiz]: https://www.wiz.io/blog/s1ngularity-supply-chain-attack
[gg]: https://blog.gitguardian.com/the-nx-s1ngularity-attack-inside-the-credential-leak/
[step]: https://www.stepsecurity.io/blog/supply-chain-security-alert-popular-nx-build-system-package-compromised-with-data-stealing-malware
[snyk]: https://snyk.io/blog/weaponizing-ai-coding-agents-for-malware-in-the-nx-malicious-package

---

Written by the maintainers of [npmscan](https://npmscan.com/), an npm package checker. Nothing here depends on it: every claim links to a public source, and the checker is the full code in this repository. Corrections welcome as issues or PRs. License: [CC BY 4.0](LICENSE-TEXT.md) for the text, [MIT](LICENSE) for the code.
