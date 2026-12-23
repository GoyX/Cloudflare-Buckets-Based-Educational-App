# The app on this computer, with made-up data

`node tests/local/world.js` starts a real MongoDB, S3-compatible storage, an e-mail catcher and the app, and prints the
address and the accounts. It needs `mongod` (or `MONGOD=/path/to/mongod`) and `ffmpeg`. Nothing leaves the computer.

- `npm run test:contract`: what the app must keep doing, checked over HTTP. The new app has to pass the same file.
  `tests/contract/access.json` lists what every address answers to a visitor, a new account, a student, an admin and a
  super admin. A deliberate change goes in `access-changes.json` with its reason, never in `access.json`.
- `node tests/local/shoot.js <folder>`: photographs every screen (phone, tablet, desktop, light, dark) and weighs it.
