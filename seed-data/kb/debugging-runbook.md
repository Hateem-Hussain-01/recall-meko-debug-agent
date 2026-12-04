# Debugging runbook — CodeBettle web team

When something breaks, follow these steps in order. The point is that the
next person never has to repeat your debugging.

## 1. Reproduce
Reproduce with the smallest possible input. Note the exact failing step, the
environment (local / preview / production), and the full error text. A
screenshot of the error is not a reproduction — paste the text.

## 2. Search Recall first
Paste the error into Recall before changing any code. If Recall finds a past
fix, apply it and verify. If it does not, continue — and record the fix when
you find it so Recall remembers it next time.

## 3. Isolate the layer
Read the top frame of the stack trace. Is the error from our code, a
dependency, or an external service? Check the failing layer's own logs
(Vercel function logs, Supabase logs, browser console) before guessing.

## 4. Fix small, verify, test
Change one thing at a time. Verify the fix in the environment where it
failed, then run `npm run format`, `npm run lint`, `npm test`.

## 5. Record the incident in Recall
Mark the diagnosis resolved in Recall with: the error, the root cause, the
fix, the repo, and who fixed it. A fix that is not recorded will be debugged
again by someone else next month.

## 6. Promote proven fixes
When a fix has been verified in production, promote it to shared memory so
every teammate's agent retrieves it. Private memory helps you; promoted
memory helps the team.
