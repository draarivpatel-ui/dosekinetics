# Security policy

## Reporting a vulnerability

Use the private GitHub Security Advisory form at [Report a vulnerability](https://github.com/draarivpatel-ui/dosekinetics/security/advisories/new). Do not open a public issue, pull request or discussion with exploit details.

Never include a live secret, token, cookie, private key, victim hostname or proprietary payload in a report. Use synthetic values and redacted transcripts.

## Supported versions

| Version | Status |
| --- | --- |
| latest `main` | Supported |

Security fixes are applied to the latest state of the default branch.

## Scope

This policy covers the static DoseKinetics browser application, including pharmacokinetic simulation state, population fixtures, therapeutic drug monitoring inputs, share links, report exports and browser rendering.

In scope:

- A cross-site scripting or HTML injection path through dosing inputs, population data, therapeutic monitoring values, share links or report output.
- A share-link decoder or serialization flaw that bypasses validation, corrupts another simulation state or executes attacker-controlled code.
- A report export or spreadsheet escaping flaw that makes generated output execute a formula or script when opened.
- A validation flaw that presents invalid, missing or hostile input as a clinically safe or verified result.
- A static asset or content-security flaw that allows attacker-controlled application code to run across an update.

Out of scope:

- Browser vulnerabilities, operating system compromise or physical access to the machine.
- Damage caused by modified copies of the static application that do not come from this repository.
- The documented educational and non-clinical scope of the simulator, unless a report shows a specific validation or output integrity failure.

## Coordinated disclosure

- Acknowledgment: within 3 business days.
- Initial triage: within 14 calendar days.
- Fix or mitigation target: within 90 calendar days for confirmed reports.
- Coordinated public disclosure: up to 90 days by default, adjusted by mutual agreement when exploitation or user risk requires a different date.
