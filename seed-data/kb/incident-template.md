# Incident template — how to record a fix in Recall

Use this shape when saving a resolved incident as a memory. One incident,
one memory. Keep it factual and specific.

```
BUG/FIX [area] [keyword] repo=<repo> fixed-by=<name> fixed-on=<YYYY-MM-DD>.
Error: <the exact error text, copied not paraphrased>
Root cause: <why it happened, in one or two sentences>
Fix: <the exact change, with file / setting names>
Verified by: <how you confirmed it works>
```

## Good example
BUG/FIX [vercel] [env] repo=codebettle-web fixed-by=Ahmad fixed-on=2026-11-21.
Error: FUNCTION_INVOCATION_FAILED 500 on the certificate API route in production only.
Root cause: RESEND_API_KEY existed in .env.local but was never added to Vercel Production.
Fix: add the variable in Vercel Dashboard > Settings > Environment Variables for Production and redeploy.
Verified by: requesting a certificate on the live site.

## Bad example
"Fixed the email bug." (No error text, no cause, no fix — unsearchable and
useless to the next person.)

## Tags
Put the area and the error keyword in square brackets at the start so Recall's
search can match on them: [nextjs] [cors], [prisma] [database], [supabase] [rls].
