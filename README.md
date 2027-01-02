# Study Hub

A home for your own HTML study apps: Google sign-in, saving and sync, offline use, backups and your study time.

Live: https://aunoyon.github.io/studyhub/

## Add an app

Tap **+ Add apps** and pick one or many `.html` files. You can also drop or paste them, or share them to the installed app.

## Saving inside an app

Use `localStorage` as usual. Study Hub saves it to your account.

To show a progress bar on the app's card, save:

```js
localStorage.setItem("hub_progress", JSON.stringify({ done: 3, total: 10 }));
```

## Changing the site

There is no build step: GitHub Pages serves these files as they are. After changing a file, raise `CACHE_NAME` in `sw.js` so phones pick up the new version.

## Firestore security rules

Each person must only reach their own data. In the Firebase console, under Firestore Database > Rules:

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /users/{uid}/{document=**} {
      allow read, write: if request.auth != null && request.auth.uid == uid;
    }
  }
}
```
