# DoseKinetics

DoseKinetics is an offline drug concentration simulator for multiple dosing in the web browser. The program simulates single-compartment and two-compartment dosing, clears the body via the Cockcroft-Gault renal function equation, and ranks dosing regimens according to the target therapeutic window.

The software was created by Aariv Patel for the Human Health track at NorCal Hacks 27.

## Educational Scope Notice

None of the five presets found in `js/pk-engine.js` have any clinical relevance; they are simply learning tools. The program runs offline in your browser without any clinical patient data or network requests, and is not medical advice.

## What It Does

Single-compartment multiple dosing uses closed-form superposition for IV Bolus, Intermittent IV infusion, and Oral absorption. You may overlay a dose that was missed, doubled, or delayed using the dashed pink line.

Two-compartment simulation supports Central, Peripheral, and Depot compartments, which use the Runge-Kutta method to solve for milligram mass balance. Renal scaling estimates Devine IBW, Adjusted Body Weight, Creatinine Clearance, and patient Half-Life. The optimizer finds dose regimens inside MEC and MTC, computes loading doses, and outputs CSV or JSON files.

The Populations & TDM panel overlays the identical regimen across six labeled fixtures (standard adult, allometric pediatric, renal impairment, hepatic clearance reduction, missed dose, and double-dose catch-up) with per-arm Cmax, Cmin, AUC per interval, window occupancy, accumulation index, and half-life. A deterministic linear-scaling therapeutic drug monitoring adjuster recommends a step-rounded dose and interval from a measured peak and trough, then re-verifies the pick against the engine.

The Reports & Verify panel exports a canonical-JSON report signed with a pure-JavaScript SHA-256 digest, plus a Markdown summary and a CSV-injection-safe comparator grid. Pasted reports are re-verified in-page, a tamper demo proves payload value edits flip the digest, `#pk=` URL bookmarks round-trip a whitelisted scenario state, and a self-test runner checks the closed-form PK invariants and FIPS 180-4 SHA-256 vectors live in the browser.

## Testing

```bash
npm test
```

The suite has 381 tests and passes with `npm test` (zero dependencies). The script enumerates each test file explicitly so the result is stable on Node 22, 24 and 26. A separate zero-dependency CDP audit (`Hark-Hackathons/dosekinetics-audit.mjs`) verifies 62 checks in real headless Chromium at 1440x900 and 390x844: no console errors, no uncaught exceptions, no external requests, no horizontal overflow.
