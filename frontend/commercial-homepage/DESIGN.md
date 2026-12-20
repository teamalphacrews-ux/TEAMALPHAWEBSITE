# Studio X OS public homepage

Help photographers and studio owners follow one booking from enquiry to delivery. Show what the team sees in the workspace, then what the client sees through a private Smart Link.

Keep homepage styles under `.xh` in the `home*.css` files alongside `src/saas/ProductHome.jsx`. The signed-in workspace has its own design rules.

## Opening

- Use the Apple Intelligence reference for the centered headline, layered screens and chapter navigation. Keep the Studio X OS mark, type and product imagery.
- Put “Get started” in the header and “Explore the workspace” below the screens. Keep the five chapter links visible as visitors scroll.
- Center the dark Overview screen in the upright phone. Place Project details and Finance beside it, with Calendar and Production tasks at the outer edges. At 700px and below, hide the two outer screens.
- Use current Studio X OS screenshots from the fictional Luma Studio workspace. Keep wedding photos, mock interfaces and real client records out of the opening.

## Type and colour

- Set headings in Manrope 800 and body text in Inter. Keep the headline to two lines and the supporting copy to one short sentence.
- Use white and pale grey `#f5f5f7` for the page, ink `#18181a` for headings and primary buttons, and blue `#065ec1` for text links. Limit the spectrum effect to the X mark and the active chapter’s glow.
- Keep content within 1100px. Reserve the black section and amber selection for the mobile tour.

## Product tour

- Let visitors choose a workspace screen, switch devices, swipe or step through captures, and zoom in. Preserve each capture’s proportions. The invoice document keeps its own appearance when other previews switch themes.
- Reveal the opening screens once. Only the mobile tour turns the phone between views. Pin that tour on screens up to 700px wide and at least 705px tall. With reduced motion, skip the reveal, rotation and pinning. Keep the view buttons available.
- Open the Client Smart Link gallery on Payments. Keep Overview, Quote, Invoice and Delivery one tap away.
- Follow the tour with integrations, team plans, guides and questions. During commercial preview, invite visitors to check availability. Avoid promising immediate access or a live trial.

## Updating screenshots

Use `src/saas/homeScreens.js` for capture paths, order, captions and the opening image set used by the build's preload. When the capture folder changes, update the social preview in `homepage.html` and record the source in [ASSETS.md](ASSETS.md). Check all three device sizes, keyboard focus, zoom and reduced motion before release.

## Account pages

Reuse the homepage wordmark, upright phone, project and finance screens in the public account frame. Put access controls before illustrations on narrow screens and omit the illustration when a form is present. Keep the selected plan visible. Distinguish a closed registration service from a failed availability check, and offer retry only on failure.
