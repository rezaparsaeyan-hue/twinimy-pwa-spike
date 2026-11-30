# Twinimy PWA spike

Throw-away proof of concept for the Twinimy Android → iPhone bridge. It answers four questions on a real iPhone:

1. Does the app work served over HTTPS from GitHub Pages?
2. Can a web app open a **WSS** connection to the Android phone when the server uses a **self-signed** certificate (installed as a trusted root via a `.mobileconfig`)?
3. Does `getUserMedia` (microphone) work inside the installed web app?
4. Does **Web Push** deliver a notification to the **lock screen**?

Nothing here is production code: the TLS key pair is embedded in the Android APK on purpose.
