# BetterFacebook

A clean, lightweight, multi-account **Facebook & Messenger** desktop client for **Windows** built with Tauri v2 and WebView2.

## Releases & Update Channels

BetterFacebook uses two Windows release channels:

- **Stable (`Release N`, tag `betterfacebook-latest`)**: Checked automatically in the background and via **Settings & Preferences -> App Updates -> Check**.
- **Rotator (`Rotator N-MM`, tag `betterfacebook-rotator`)**: Rolling testing builds published from `main`, installable on demand via **Settings & Preferences -> App Updates -> Install Latest Rotator (Testing)**.

Every in-app update streams over HTTPS, verifies the installer's SHA-256 checksum and expected byte size in Rust, flushes WebView2 cleanly to preserve Messenger End-to-End Encrypted storage, runs the silent installer, and relaunches automatically.

## Core Highlights

- **Native App Experience (No Edge WebView Leaks)**: Replaces Edge WebView2's built-in offline/connection error pages with a Facebook-styled native error overlay that retries automatically when connectivity returns, disables Edge password/autofill/swipe prompts, blocks browser dev/chrome shortcuts and `edge://`/`chrome://`/`view-source:` navigations, and strips Edge-branded entries from editable right-click menus while preserving Windows spellcheck and edit actions.
- **iPad-Inspired Native Sidebar & Adaptive Theme**: Collapsible `204px` / `64px` navigation rail (`Home`, `Messenger`, `Notifications`, `Friends`, `Video`, `Groups`, `Marketplace`, `Post`, and profile `Menu`) with live unread counters, split-screen responsiveness (`520x480` minimum window), and instant Meta Dark / Light synchronization.
- **1 / 2 / 3 Column Gap-Filling Masonry Feed**: Multi-column Home Feed layout with bounded scroll-virtualization height-locking, zero-reflow sentinel lookahead, synchronous scroll anchoring, and aligned Stories tray.
- **Unblocked End-to-End Encrypted Messenger**: Full support for encrypted personal chats and Facebook's 6-digit Secure Storage PIN persistence, native WebView2 Client Hints parity, pinned `www`/`web` origin stability across all Facebook routes, graceful WebView recovery, and cache-only **Repair Encrypted Chats** recovery.
- **4-Layer Ad & Clutter Filtering**: Blocks Sponsored posts, Right Rail promos, Reels trays, Friend Request notifications, People You May Know, and unfollowed Suggested Pages/Groups while preserving friend-shared posts and legitimate media.
- **Isolated Multi-Account Switching**: Separate per-account WebView2 `data_directory` profiles (`%LOCALAPPDATA%\com.maru.betterfacebook\profiles\<id>`) with smooth in-window switching, real Facebook account names, drag-and-drop uploads, native media downloads, multi-hop external link unwrapping, scoped video autoplay blocking, and Windows single-instance activation.

## Installers

- **Latest Stable NSIS Setup**: `BetterFacebook-latest-x64-setup.exe` (recommended)
- **Latest Stable MSI**: `BetterFacebook-latest-x64.msi`
- **Versioned Stable Installers**: `BetterFacebook-r<N>-x64-setup.exe` / `BetterFacebook-r<N>-x64.msi`
- **Rolling Rotator Installers**: `BetterFacebook-rotator-x64-setup.exe` / `BetterFacebook-rotator-x64.msi`
