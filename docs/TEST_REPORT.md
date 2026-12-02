# Automated Test & Verification Report

**Application**: AI Creator Growth Studio (NEXORA AI)  
**Test Suite**: `tests/studio.test.ts` (`npm test` via `tsx --test`)  
**Runtime**: Node.js `v22.23.5`, `node:sqlite` (WAL mode), Express 4, FFmpeg / FFprobe  

## Test Execution Summary

All **6 suites / 13 test cases** executed against a real HTTP server + isolated temporary SQLite database and real FFmpeg/FFprobe media artifacts:

| Suite | Coverage | Result |
| --- | --- | --- |
| **1. Authentication, Registration Lock & TOTP 2FA** | First-run owner claim, permanent block on second registration (`403`), RFC 6238 TOTP setup/verify/login, recovery-code password reset | Passed |
| **2. Encryption Vault, SSRF, Path Traversal & CSRF Guards** | AES-256-GCM secret round-trip, API secret masking verification, blocking `127.0.0.1` / `169.254.169.254` / `localhost` / `file://`, path boundary resolution, `401` unauthenticated & `403` CSRF cookie guard | Passed |
| **3. OAuth Token Refresh & Permission Expiry Handling** | YouTube refresh-token exchange, updating encrypted access token, detecting `401` revoked permissions and marking `expired` | Passed |
| **4. Analytics Normalization, Video Upload, FFmpeg & Thumbnail Validation** | Platform-isolated analytics snapshots, date-range queries, real generated MP4 upload & `ffprobe` metadata, `1280x720` PNG thumbnail validation, authenticated private `/stream` enforcement | Passed |
| **5. SEO Quality Rules, IST Scheduling, Approval Gate & Publishing Lock** | Deterministic YouTube/Instagram/Facebook SEO compliance rules & revisions, `Asia/Kolkata` slot recommendation flagging `<10` snapshots as `Experimental`, blocking unapproved publish (`400`), duplicate idempotency rejection (`409`), overlapping cron job lock | Passed |
| **6. AI Provider Failover, Error Classification & Notifications** | Non-retryable `QUOTA_EXHAUSTED` classification & single-attempt immediate failover from primary provider (`gemini`) to backup (`openai`), In-App notification dispatch & readback | Passed |

## Build & Static Verification

- `npm test` -> **13 passed, 0 failed**
- `npm run lint` (`tsc --noEmit`) -> Verified cleanly alongside Vite production bundle build (`npm run build`)
