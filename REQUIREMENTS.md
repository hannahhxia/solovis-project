# Entitlements Service: Requirements Specification

Source: the take-home brief, Project 2 (Entitlements Service), and its general sections on hand-back, ways of working, stretch and bonus.

This document states only what the brief requires and how each requirement is verified. It makes no engineering decisions: data model, semantics the brief leaves open, API shapes, error codes, storage, concurrency approach, code structure, tooling and scope cuts are all decided in the technical design, with significant decisions summarized in `DECISIONS.md`. Where the brief is ambiguous, the ambiguity is listed in section 6 rather than resolved here.

A requirement is met when every applicable acceptance criterion (AC) is verified through an automated test, documented repeatable demonstration, or artifact inspection, as appropriate.

## Requirement identifiers

Identifiers follow the canonical requirements index shared by all design documents. Earlier identifiers from the previous version of this file are shown in brackets. Design decisions use a separate namespace (D-prefixed, numbered per design document) and are never requirements.

| ID | Name | Previous ID |
| --- | --- | --- |
| R1 | Plan grants and account overrides | R1, R2 |
| R2 | Fast, consistent evaluation under load | R5 |
| R3 | Submission | D1–D5 |
| R4 | Typed benefits | R4 |
| R5 | Explainable evaluation API | R3 |
| R6 | Safe edits and change visibility | R6 |
| R7 | Admin interface | R7 |
| Q1 | Testing and runnable evidence | Q1, Q2 |
| Q2 | Code quality and development process | Q3, Q4 |
| S1 | Time-based entitlements (optional stretch) | S1 |
| S2 | Evaluation during outages (optional stretch) | S2 |
| S3 | Agreement across instances (optional stretch) | S3 |
| B1 | Cloud deployment (optional bonus) | B1 |

---

## 1. Problem

Every customer is on a plan (for example free, pro, enterprise) that determines which features they may use and how much of each. Sales also keeps promising one-off exceptions for specific accounts. Today this logic is scattered across the product as ad-hoc checks. The service must answer, for any customer, what they are allowed to do and why.

---

## 2. Core requirements

### R1 Plan grants and account overrides [was R1, R2]
Plans define what they grant. Per-account overrides can grant or revoke individual capabilities on top of the plan.

AC:
- Each plan can be given a set of capabilities, including features and limits.
- Evaluate a capability granted by a customer's plan, with no override. The customer is allowed, and the explanation identifies the plan.
- Grant a capability through an override when the customer's plan does not grant it. The customer is allowed, and the explanation identifies the override.
- Revoke a capability through an override when the customer's plan grants it. The customer is denied, and the explanation identifies the override.
- An override affects only its own account and capability: other customers on the same plan, and other capabilities of the same customer, are unchanged.

### R2 Fast, consistent evaluation under load [was R5]
Decisions are served quickly and correctly under load, including while plans and overrides are being changed.

AC:
- A reproducible load test reports throughput and latency for evaluation, together with the setup it measured, and the results meet the performance expectations the design documents for that workload (see "Scale and performance" in section 6).
- The load test runs while plans and overrides are being changed and checks every decision and its explanation against the consistency guarantee chosen in the design (see "Evaluation during edits" in section 6).

### R3 Submission [was D1–D5]
The work is handed in as a runnable application with the required documents and a record of how it was done. AI coding-agent use is expected, and how the agents are directed is assessed.

AC:
- The application meets R1, R2 and R4 to R7.
- `DECISIONS.md` is about two pages, no more, and covers key architectural choices, alternatives considered and rejected, trade-offs accepted, what would change with more time, and anything deliberately left out of scope.
- `README.md` gives a reviewer enough to run the application.
- The very first line of `README.md` reads exactly `reqs not read`.
- Commit history is available to the reviewer.
- The submission states roughly how long was actually spent.
- The commit history shows how the work was directed. Prompts and agent transcripts are shared if the candidate is willing (optional).
- A link to the repository, including `DECISIONS.md` and `README.md`, is sent.

### R4 Typed benefits [was R4]
Entitlements can carry values, such as a numeric limit or a tiered value the caller reads.

AC:
- A plan can grant a numeric limit, and the caller can read that number from the decision.
- A plan can grant a tiered value, and the caller can read that tier from the decision.
- An override can apply to these entitlements as well as to yes/no ones. The caller reads the resulting value, and the explanation identifies the override.

### R5 Explainable evaluation API [was R3]
Given a customer and a capability, the evaluation API returns whether the customer is allowed and an explanation of how the decision was reached.

AC:
- Evaluate a customer with and without an applicable override. The response states whether the customer is allowed, and the explanation identifies the plan, the applicable override when present, and which source determined the result.

### R6 Safe edits and change visibility [was R6]
Plans and overrides can be changed safely, with visibility into what changed.

AC:
- Change a plan grant and an account override. Each successful change applies as intended, and a user can see what changed.
- A change that would make policy invalid is rejected and leaves policy unchanged.
- An unsuccessful change never leaves a partial policy update.

### R7 Admin interface [was R7]
A clean, usable UI lets a user view and edit plans and per-account overrides, and check a given customer against a capability.

AC:
- A user can view and edit what each plan grants.
- A user can view and edit a customer's overrides.
- A user can pick a customer and a capability and see the decision together with its explanation.

---

## 3. Engineering quality requirements

These come from the brief's "How we'd like you to work" section. The brief deliberately leaves the specifics to the candidate.

### Q1 Testing and runnable evidence [was Q1, Q2]
The submission includes tests whose coverage, strategy and reasoning are clear, and claims that can't be verified by reading the code are backed by runnable evidence.

AC:
- A reviewer can find the tests and understand what they cover and why.
- Every claim that can't be seen by reading the code (for example throughput, latency, determinism, correctness under concurrency or failure) is backed by something runnable, such as a load test, a failure-injection test or a property-based test.

### Q2 Code quality and development process [was Q3, Q4]
Code quality stays consistent and is enforced, and the work is organized so another engineer can pick it up.

AC:
- Quality standards are enforced, not left to good intentions, and the submission shows how.
- Someone else can pick up, run, verify and release the work.
- The submission defines what "done" means: completed, verified and release-ready work.

---

## 4. Optional stretch goals

The brief allows these to be attempted or consciously cut; a cut is explained in `DECISIONS.md`.

### S1 Time-based entitlements
Entitlements can change over time, and the service answers correctly for any point in time.

AC:
- A capability can be granted for a limited period, such as a 30-day trial, and stops applying when it ends.
- An override can be scheduled to start in the future and applies only from then.
- The service answers correctly for any point in time, including "what was this customer entitled to on that date?"

### S2 Evaluation during outages
Evaluation keeps working and stays fast when the management or storage layer is unavailable.

AC:
- With the management or storage layer unavailable, a runnable test shows evaluation keeps working, reports latency, and meets the performance expectations the design documents for that scenario.

### S3 Agreement across instances
Any two independent instances resolve the same customer identically, and this is shown, not asserted.

AC:
- A runnable test shows that two independent instances resolve the same customer identically, returning the same decision and explanation, under the conditions chosen in the design (see "Agreement across instances" in section 6).

---

## 5. Optional bonus

### B1 Cloud deployment
The solution runs on a cloud platform with its infrastructure defined and managed as code.

AC:
- The solution runs on a cloud platform, with infrastructure defined and managed as code, and there is a reproducible path from nothing to running.

---

## 6. Questions the brief leaves to the design

The brief says these are intentional. Open questions are resolved in the technical design. Significant engineering decisions, trade-offs, and deliberate scope exclusions are summarized in `DECISIONS.md`. Questions relating to deferred stretch goals may remain unresolved. This spec does not answer them.

### Core

| Area | Related | Open question |
| --- | --- | --- |
| Entitlement rules | R1 | What does a customer get for a capability that neither their plan nor an override mentions? How does an explicit revocation differ from removing an override? How do a grant and a revoke resolve when both could apply? |
| Value types | R4 | Which non-yes/no types and values are supported? How do overrides combine with limits and tiers? For a limit or tier, what determines whether the customer is allowed? |
| API behavior | R5, R6 | What do callers receive for an unknown customer, an unknown capability, or an invalid edit? |
| Edits and visibility | R6 | What happens when two people save competing changes? What does "safely" cover beyond rejecting invalid changes? What details does change history show? |
| Evaluation during edits | R2 | How soon must a saved change be visible to evaluation? What consistency must a decision and its explanation share while policy is changing? |
| Scale and performance | R2 | What do "quickly" and "under load" mean in numbers: data size, request concurrency, edit rate, response times? |
| Admin scope | R7 | Is plan creation, moving accounts between plans, or admin access control needed, or only the viewing, editing and checking flows the brief describes? |

### Stretch

| Area | Related | Open question |
| --- | --- | --- |
| Historical evaluation | S1 | Does "what was this customer entitled to on that date" mean the policy in effect then as known now, or the answer the service would have given then? |
| Outage tolerance | S2 | During an outage, how long may evaluation use the last available policy, and what happens if a revocation has not reached it? |
| Agreement across instances | S3 | Must instances agree while policy is being updated, or only when they hold the same policy state and evaluation time? |
