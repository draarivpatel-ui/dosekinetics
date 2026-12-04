# DoseKinetics Devpost Submission

## Elevator pitch

DoseKinetics is an offline pharmacokinetic studio that makes therapeutic windows visible: simulate multi-dose concentration curves, scale clearance for renal and hepatic covariates, compare population fixtures, and export digest checked evidence. It turns opaque dosing arithmetic into an interactive educational bench with strong warnings against clinical use.

## Links

- Live demo: <https://aariv.xyz/dosekinetics/>
- Repository: <https://github.com/draarivpatel-ui/dosekinetics>

## 60 second judge demo script

1. Open the live demo. Point out the **Offline Deterministic Engine** and **Educational Simulation Only** badges, plus the educational scope notice under the hero. Click **Run 30s Judge Demo** above the fold: it loads the narrow-window oral fixture, solves a window-aware regimen, computes steady-state peak and trough, replays a missed dose, and fills the live proof verdict card with recovery evidence and the non-clinical educational boundary. The four KPI cards show Cockcroft-Gault CrCl, patient half-life, steady peak and trough, and time in therapeutic window.
2. In **Drug Fixture & Regimen**, open **Illustrative Drug Profile** and choose a fixture such as **Methylxanthine Profile (Narrow Window)**. Adjust **Maintenance Dose (mg)**, **Dosing Interval (tau)**, **MEC Effective Floor**, or **MTC Toxic Ceiling**. The plasma chart and KPI readouts update without a network request.
3. On **01 Regimen & Curves**, change **Perturbation Event** to **Missed Dose**, **Doubled Dose**, or **Delayed Dose**, then change **Target Dose #** or **Delay Offset (hours)**. The pink dashed comparison curve and perturbation summary show the consequence. Click **Solve Loading Dose** to compute a first dose from the current regimen.
4. Open **02 Two-Compartment** and show the central and peripheral mass chart plus alpha, beta, steady-state volume, and RK4 mass conservation. Open **03 Renal & Equations**, change age, weight, height, sex, or serum creatinine in **Patient Covariates**, and walk through ideal and dosing weight, Cockcroft-Gault CrCl, renal-adjusted clearance, elimination constant, and half-life.
5. Open **04 Optimizer & Data** and show ranked maintenance and loading regimens with Css peak, Css trough, percent in window, and status, followed by the sampled concentration table.
6. Open **05 Populations & TDM**. Toggle the six labeled fixture chips: Standard Adult, Pediatric Weight-Based, Renal Impairment, Hepatic Reduced, Missed Dose, and Double-Dose Catch-Up. The shared chart and comparator table update side by side. In the TDM adjuster, click **Use Simulated Levels**, then **Recommend Adjustment** to show step-rounded dose and interval candidates verified against the engine.
7. Open **06 Reports & Verify**. Click **Integrity JSON**, **Markdown Report**, or **Comparator CSV**. Then click **Verify Pasted Report**, **Run Tamper Demo**, **Generate Bookmark Link**, and **Run Self-Tests** to demonstrate digest verification, mutation detection, state restoring `#pk=` bookmarks, and in page deterministic checks.

## Inspiration

Pharmacokinetics is often taught as a chain of equations, but the safety problem is spatial: a regimen either stays inside the therapeutic window or it does not. DoseKinetics was inspired by the gap between memorizing Cockcroft-Gault, half-life, accumulation, and therapeutic monitoring formulas and actually seeing how those quantities move a concentration curve.

## What it does

The application simulates single-compartment multiple dosing for IV bolus, intermittent IV infusion, and oral routes using closed-form superposition. It also simulates two-compartment distribution with central, peripheral, and depot mass balance using Runge-Kutta integration. Users can test missed, doubled, and delayed doses; estimate Devine ideal body weight, dosing weight, and Cockcroft-Gault creatinine clearance; scale renal and non-renal clearance separately; and rank regimens against MEC and MTC bounds.

The Populations and TDM panel overlays shared regimen inputs across six labeled fixtures: standard adult, allometric pediatric, renal impairment, hepatic clearance reduction, missed dose, and double-dose catch-up. The pediatric arm converts the adult dose to a mg/kg rate. The therapeutic drug monitoring adjuster uses measured peak and trough values to recommend step-rounded dose and interval candidates, then re-verifies the pick against the engine.

The Reports and Verify panel exports canonical JSON with a SHA-256 integrity digest, a Markdown summary, and a CSV-injection-safe comparator grid. Reports can be pasted back for verification, a tamper demo shows mutation detection, whitelisted `#pk=` bookmarks restore scenario state, and in page self-tests exercise PK invariants and FIPS 180-4 SHA-256 vectors.

## How we built it

DoseKinetics is plain HTML, CSS, and JavaScript with no runtime dependency, build step, server state, or application network request. `js/pk-engine.js` contains the dosing schedule builder, closed-form one-compartment math, two-compartment integration, renal and hepatic clearance scaling, optimizer, CSV export, and validation. `js/pk-populations.js` contains the population comparator and TDM adjuster. `js/pk-report.js` contains canonical report construction, hashing, bookmark encoding, and verification. `js/ui-svg.js` renders charts with DOM nodes rather than markup injection. `js/app.js` binds the interface.

The shipped page uses a strict Content Security Policy with `default-src 'self'`, scripts limited to self, no inline scripts, no objects, no cross-origin forms, and `connect-src 'none'`. Application values are written through text or DOM nodes, not HTML strings.

## Challenges

The main modeling challenge was separating renal clearance estimation from drug clearance. Cockcroft-Gault estimates creatinine clearance; it does not directly clear a drug. The implementation scales only the renal fraction of fixture drug clearance by the creatinine-clearance ratio, while a separate hepatic multiplier scales the non-renal fraction.

The main trust challenge was making exports tamper-evident without overstating them. The SHA-256 digest is unkeyed, so it proves canonical-payload consistency, not signer identity. The interface and README state that limitation plainly. Additional hardening work covered CSV formula injection, hostile bookmark payloads, numeric clamping, non-finite input rejection, and markup injection sinks.

## Accomplishments

- A complete offline multi-compartment simulator with regimen, renal, optimizer, population, TDM, reporting, bookmarking, and self-test workflows.
- A 1-click **Run 30s Judge Demo** above the fold that drives the real engine through preset loading, regimen solving, steady-state proof, missed-dose recovery, and educational-boundary copy rather than a scripted static overlay.
- Five clearly labeled illustrative fixtures rather than clinical drug recommendations.
- Deterministic missed, doubled, and delayed dose comparisons on the same chart as the nominal regimen.
- Explicit renal and hepatic clearance scaling rather than a misleading direct substitution.
- Canonical digest checked reports, a working tamper demo, strict scenario bookmarks, and CSV-injection-safe comparator output.
- A 392 test zero dependency `npm test` suite covering engine math, populations, TDM, reports, DOM wiring, hardening, regressions, social-card metadata, and shipped security invariants.

## What we learned

We learned that scientific interfaces need both equations and consequences. Seeing a trough fall below MEC or a peak cross MTC teaches the meaning of accumulation faster than a formula alone. We also learned that educational scope has to be designed into the product, not appended at the end: fixture names, disclaimers, report copy, export text, and documentation all avoid presenting illustrative profiles as prescribing guidance.

## What is next

Next steps are expert review by pharmacometrics educators, more diverse synthetic compartment fixtures, clearer visual separation between fixture arithmetic and validated clinical models, print friendly teaching worksheets, and additional browser accessibility testing. The project should remain educational unless domain experts validate every model, fixture, label, and workflow for a clinical context.

## Automated assistance disclosure

Automated coding assistance helped review implementation details, documentation, and submission readiness for this project. The application itself is deterministic local JavaScript; it does not send input to an external inference service or generate clinical advice. Automated tests and repository documentation were used to check the final behavior and claims.

## Verification

No package install is needed. Run the exact repository test command:

```
npm test
```

The test script enumerates each test file explicitly for stable behavior across supported Node versions.
