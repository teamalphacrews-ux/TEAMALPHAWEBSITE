# Studio X OS public homepage

Help photographers and studio owners follow one booking from enquiry to delivery. Show what the team sees in the workspace, then what the client sees through a private Smart Link.

The commercial homepage uses components in `src/saas` and styles scoped under `.xh.fx-home` or the `fx-` and `xf-` classes. Preserve the separate signed-in and noncommercial layouts.

## Opening and typography

- Keep the two-line Manrope headline, supporting copy and primary action together on narrow screens. Use a solid first line and a blue-to-violet finish on the second line in Default mode. Day and Dark adjust contrast for their backgrounds.
- Use the actual workspace on both devices. Visitors can switch between Overview, Shoot day and Client link, open a screenshot or follow the link to its interactive demo.
- Keep the header compact. The Explore menu should follow the page order and close when a visitor chooses a link. Always provide access to the three appearance choices.
- Tie the ribbon and chapter reveals to scroll position in both directions. Preserve the static page when JavaScript is unavailable and skip scroll animation when reduced motion is requested.

## Product tour

- Show the six-step wedding workflow first, followed by the couple’s Smart Link demo. Let visitors choose a workspace screen, switch devices, swipe or step through captures, and zoom in. Preserve each capture’s proportions. The invoice document keeps its own appearance when other previews switch themes.
- Show the responsive screen ensemble in the Design chapter. Only the mobile tour turns the phone between views. Pin that tour on screens up to 700px wide and at least 705px tall. With reduced motion, skip the reveal, rotation and pinning. Keep the view buttons available.
- Open the Client Smart Link demo on the gift introduction. Keep Overview, Quote, Invoice and Delivery one tap away.
- Show actual Team Chat and Finance captures beside their chapter text with a zoom control and a direct link to the corresponding tour screen. Preserve integrations, team plans, examples, guides, questions and policy links.

## Updating screenshots

Use `src/saas/homeScreens.js` for capture paths, order, captions and responsive previews and mode-specific phone recordings. When the capture folder changes, update the social preview in `homepage.html` and record the source in [ASSETS.md](ASSETS.md). Check all three device sizes, keyboard focus, zoom and reduced motion before release.

## Account pages

Reuse the homepage wordmark, upright phone, project and finance screens in the public account frame. Put access controls before illustrations on narrow screens and omit the illustration when a form is present. Keep the selected plan visible. Distinguish a closed registration service from a failed availability check, and offer retry only on failure.
