# Security of the new app

`SECURITY-REQUIREMENTS.md` lists the requirements of the Express app; all of them hold here too, and the contract tests run the same checks
against both. This page says what we protect against, how, and what is still open.

| Threat | What stops it | Proven by |
|---|---|---|
| A student opens what they did not buy: course, file, video key | Every function in `server/core` asks the database who this is and what they own, on every request. One policy decides about files | contract: access table for every address and five kinds of visitor; "search knows only what its owner may see" |
| A locked or hidden file is found out | Locked files are named without an identifier; hidden ones are not named; others see no files at all | contract |
| An account is shared | One device for a student; a new sign-in ends the old one. Up to 90 days while in use | contract |
| Videos are copied by a program | AES-128. The key is given only to owners, and locked for the one page that asks, so download programs and extensions cannot use it. The lists are locked too. Extensions that record inside the page are put out (`ui/shield.ts`), and Chrome refuses to copy the picture. A program written for this app alone, by somebody with a paid account, is not stopped by this. More than 40 different lectures an hour or 150 a day by one student are refused and logged (`video.too_many`) | contract: video; `video.test.mjs`; e2e: protection, with a real recording extension |
| Videos are recorded from the screen | Cannot be prevented without DRM. The student's number moves over the picture (never beside it), also in full screen on every phone, so a copy shows whose it is | e2e: protection |
| An admin account is taken over | Second step with an app; password again for whatever deletes or removes; roles read on each request; super admins only from the server's settings; history nobody can delete | contract: admin |
| A harmful file is uploaded | Only super admins and admins; type, size and contents checked; opened as a download in a sandbox without scripts | contract, `inspection.test.js` |
| An upload of a video is misused | Only admins; each upload belongs to who began it. The server makes id and key, and signs an address for one piece of the plan with its exact size, for 15 minutes. Pieces of a published lecture are given no new address. Whether courses and uploads are allowed is asked of the settings at every way in, not only on the screens. WebAssembly is allowed only for the file of the encoder, never for pages | e2e: encoder, "the server trusts nothing the browser says" and "the super admin stops new courses and new uploads" |
| The open connection is used from another site, or after signing out | Only our own address may open it, with a valid session. It is told only what is for that person, each request over it is checked like any other, and it is closed when the session ends | live |
| A private chat is read or written by someone else | Every call looks up in the database who asks and which two people the chat is about; an id opens nothing. Lock and switch are checked on the server at the moment of writing. Text is shown as text; only whole `https` addresses become links. At most 40 messages a minute. |
| A slide, the site's icon or the splash screen carries something harmful | Super admins only; pictures are drawn again in the browser or limited to four image types, served with a fixed type under a random name. A slide links to a page of the site or an `https` address, nothing else. The words of the splash screen are written as text, never as HTML. |
| Guessing passwords | Slow hash (bcrypt 12); counted by account and by address, in the database, so also over several servers. Limits by address are wide, because many students share one | contract |
| Finding out who has an account | The same answer and the same time for known and unknown addresses | contract |
| Scripts put into a page (XSS) | Scripts only from this site and with this answer's nonce; React escapes text | contract: headers; browser tests stop at any violation |
| Acting through another site (CSRF) | `SameSite` cookie, and a request from another site is refused | contract |
| Private data in a cache | Pages, data, keys and files are `no-store`; the service worker keeps one page without personal content; no shared page cache is set up | contract: headers; e2e: signing out |
| The server is made to call an inner address (SSRF) | It calls only R2, Resend, the model, and a fixed list of push services | `push.test.mjs` |
| The database or bucket is copied by a stranger | Passwords and tokens are hashed, the second step's secret and the nightly copies are encrypted with `PRIVATE_KEY` | contract: backup |
| A dependency is attacked | Nine direct dependencies and what the build needs, exact versions, lock file; CI refuses known serious holes and lists every part (SBOM) | "New app" in GitHub Actions |
| Secrets in this public repository | Settings exist only at the host; logs hold no names, addresses or tokens. Cloudflare's own line for each request is off, because it would keep reset links and IP addresses | – |

**Updates:** a critical hole in Next.js, React or the database driver is released within 24 hours, a serious one within a week. GitHub → Settings →
Code security → "Dependabot alerts" and "Secret scanning" send the message; the owner switches them on.

## What is kept, and how long
| Data | For how long |
|---|---|
| Account, courses, progress | while the account exists; a super admin can hand out a copy or erase it |
| Sign-in history | 180 days |
| Days of activity | 400 days |
| Notifications, searches without a result (words only, no person) | 90 days |
| Closed support messages, with device and address | 180 days |
| Nightly copies | 14 days, so an erased account disappears from them after 14 days |

## Open
- **For a lawyer:** the words of the privacy page, which country's law applies, and how long payment-related data must be kept.
- **Videos: what remains possible.** Recording the screen (only paid DRM such as Widevine and FairPlay hinders that; there is no free service for it, and
  the free "Clear Key" of browsers hides nothing). A skilled person can take the key out of their own browser's memory, or pretend to be an old iPhone;
  number and limit then still apply. iPhones play full screen in Apple's own player, where the number is not shown.
- Addresses of encrypted pieces work for six hours and contain the storage's access key *id* (not its secret), as every signed address does.
  After a course is taken away, a player that is already open stops at its next report, within about two minutes; a new one does not start.
- MongoDB accepts connections from everywhere, because Workers have no fixed address. Its password is the protection: long, random, used nowhere else.
- No virus scan on Workers. On Node, `CLAMAV_HOST` adds one. Contents are checked on both.
- `style-src` allows inline styles, as today. Scripts do not.
- The cookie's name has no `__Host-` prefix: changing it would sign everybody out.
