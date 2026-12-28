---
title: A forgotten password
tags: [api, auth, email]
updated: 2026-12-28
---

# A forgotten password

For travellers and creators alike. Code: `src/people/password-resets.ts`, `password.controller.ts`.

| Route | Who | Body and answer |
|---|---|---|
| `POST /auth/password/forgot` | anyone, 5 a minute for one internet address | `{email}` → `{sent: true}` |
| `POST /auth/password/reset` | anyone, 10 a minute | `{email, code, password}` → the same as `POST /auth/login` |

- The answer to `forgot` is the same for an address without an account; the email goes out afterwards. Problems are only in the server log.
- The code: six digits, 15 minutes, five tries, one a minute (`EmailCodes`, shared with joining), and six a day for one address. Held in memory: a restart or deploy ends open codes.
- The account is looked up in Supabase Auth, not in `profiles`: the email there can differ from the one they sign in with.
- It also gives a password to someone who came with Google. Both ways in work after it.
- A new password does not end sign-ins on other phones.
- Emails: Resend, `RESEND_API_KEY`, from `ACCOUNT_MAIL_FROM` (`Travelhues <account@travelhues.in>` when unset). Without the key the route answers 503.
