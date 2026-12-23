# HYGANGZ TOOL Android

Android package for the existing HYGANGZ TOOL service.

- Application ID: `com.hygangz.tool`
- Display name: `HYGANGZ TOOL`
- Production origin: `https://hygangz-tool-render-ux5o.onrender.com`
- Authentication, KEY validation, APIs and live data continue to use the existing production backend.

## Build

GitHub Actions workflow: `.github/workflows/android-apk.yml`

Run it from the Actions tab (Build HYGANGZ Android APK). The debug APK is uploaded as the artifact `HYGANGZ-TOOL-Android-APK`.

## Important

This first Android package is a native Capacitor container around the existing production web application. It keeps feature parity and shared accounts/data without duplicating the web app's business logic. The app requires an internet connection. It is not yet a fully offline Flutter rewrite.
