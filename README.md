# DoseKinetics

DoseKinetics is an offline drug concentration simulator for multiple dosing in the web browser. The program simulates single-compartment and two-compartment dosing, uses Cockcroft-Gault estimated creatinine clearance as an input to a separate renal/hepatic clearance-scaling model, and ranks dosing regimens according to the target therapeutic window.

The software was created by Aariv Patel for the Human Health track at NorCal Hacks 27.

**Live demo:** <https://aariv.xyz/dosekinetics/>

**Devpost submission:** [DEVPOST_SUBMISSION.md](DEVPOST_SUBMISSION.md)

## Educational Scope Notice

None of the five presets found in `js/pk-engine.js` have any clinical relevance; they are simply learning tools. The program runs offline in your browser without any clinical patient data or network requests, and is not medical advice.

## What It Does

Single-compartment multiple dosing uses closed-form superposition for IV Bolus, Intermittent IV infusion, and Oral absorption. You may overlay a dose that was missed, doubled, or delayed using the dashed pink line.

Two-compartment simulation supports Central, Peripheral, and Depot compartments, which use the Runge-Kutta method to solve for milligram mass balance. Renal scaling estimates Devine IBW, dosing weight and Cockcroft-Gault creatinine clearance. The creatinine-clearance ratio scales only the renal fraction of fixture drug clearance, while an optional hepatic multiplier scales the non-renal fraction; together they determine patient clearance and half-life. The optimizer finds dose regimens inside MEC and MTC, computes loading doses, and outputs CSV or JSON files.

The Populations & TDM panel overlays shared regimen inputs across six labeled fixtures (standard adult, allometric pediatric, renal impairment, hepatic clearance reduction, missed dose, and double-dose catch-up) with per-arm Cmax, Cmin, AUC per interval, window occupancy, accumulation index, and half-life. Adult, renal and hepatic arms keep the same absolute dose. The pediatric arm converts the adult dose to a mg/kg rate on the adult dosing weight and applies that rate to its fixture weight, while missed and catch-up arms deliberately alter events. A deterministic linear-scaling therapeutic drug monitoring adjuster recommends a step-rounded dose and interval from a measured peak and trough, then re-verifies the pick against the engine.

The Reports & Verify panel exports a canonical-JSON SHA-256 integrity report, plus a Markdown summary and a CSV-injection-safe comparator grid. Pasted reports are re-verified in-page, a tamper demo proves payload value edits flip the digest, `#pk=` URL bookmarks round-trip a whitelisted scenario state, and a self-test runner checks the closed-form PK invariants and FIPS 180-4 SHA-256 vectors live in the browser. The digest is unkeyed; anyone can edit the payload and recompute it, so verification proves canonical-payload consistency, not signer identity.

## First run

No install or build step is needed. From this folder run:

```bash
python3 -m http.server 8000
```

Then open `http://localhost:8000/`. The application is plain HTML, CSS and JavaScript and makes no application network requests.

## Testing

```bash
npm test
```

The suite has 385 tests and passes with `npm test` (zero dependencies). The script enumerates each test file explicitly so the result is stable on Node 22, 24 and 26. A historical external Chromium audit reported 62 checks. That script lives outside this repository, the tested commit was not recorded here, and a standalone clone cannot reproduce the claim; it is not fresh browser acceptance evidence.
