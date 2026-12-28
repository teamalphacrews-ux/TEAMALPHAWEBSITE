# Commercial homepage assets

The homepage serves its artwork and fonts from the application’s public assets. Brand names and product marks belong to their respective owners.

| Asset | Source |
| --- | --- |
| Studio X OS wordmark, symbols, lockup, and icons | Studio X OS owner-supplied artwork. The public brand package contains its asset index. |
| Google Calendar logo | Unmodified [Google Calendar product artwork](https://www.gstatic.com/images/branding/productlogos/calendar_2020q4/v13/192px.svg). [Google brand guidance](https://about.google/brand-resource-center/products-and-services/). |
| Gmail logo | Unmodified [Gmail product artwork](https://fonts.gstatic.com/s/i/productlogos/gmail_2020q4/v8/192px.svg). [Google brand guidance](https://about.google/brand-resource-center/products-and-services/). |
| WhatsApp logo | The original 2026 green digital glyph from the [WhatsApp Brand Resource Center](https://www.meta.com/brand/resources/whatsapp/whatsapp-brand/). |
| Inter, Manrope and Urbanist | The public `assets/fonts` folder contains the bundled SIL Open Font Licenses. |
| Commercial tour | Current local Studio X OS browser captures of Luma Studio, with fictional people, crew messages, bookings, payments and project documents. The current set lives in `public/assets/studio-x-os/screens/home-vision-20261223/`. |
| Overview walkthroughs | Three silent phone recordings of the same sample workspace in Default, Day and Dark. Each 786 × 1704 H.264 clip scrolls to Studio pulse, opens the chart, switches between seven days and eight weeks, then returns to the overview. |
| Original noncommercial tour | Chromium captures from build `5abf898` are retained separately under `home-20261215` and `home-opening-20261215`. |
| Phone hardware | The supplied front frame and back artwork are documented in the [device asset notes](../public/assets/studio-x-os/devices/README.md). |

## Capture set

The [screen catalogue](../src/saas/homeScreens.js) lists 37 views including Team Chat. Desktop uses 1440 × 900 at 1.5×, tablet uses 820 × 1180 at 1.5× and phone uses 393 × 852 at 2×.

- All 30 workspace views and six Client Smart Link views have three appearances. Default (Vision) has no suffix, Day uses `-light` and Dark uses `-dark` before the device name.
- The six client views cover the project overview, the proposal, the accepted quote, the client invoice, the payment schedule and delivery updates. The overview and proposal use a still frame of the Smart Link animation with reduced motion enabled.
- The standalone invoice preserves the studio's document design in all modes.

The December 29 refresh adds nine WhatsApp automation captures across phone, tablet and desktop in all three themes. The sample studio used a simulated provider. No client messages were sent.

The December 28 refresh replaces 99 full-size screenshots and 54 responsive variants across Overview, Projects, Project details, Enquiries, Quotations, Invoices, Calendar, Finance, Team chat, Production and Shoot day. All three Overview clips were recorded again. Captures used the local sample studio with a fixed December 14 calendar, a fictional wedding, sample crew conversations and a simulated ₹2,80,000 booking with ₹84,000 paid. Network requests outside the preview were blocked.

The commercial tour uses 327 full-size WebP captures, 69 responsive-size images and three phone recordings. When replacing a referenced capture, regenerate its phone variants at 256 and 480 pixels, tablet variants at 320 and 560 pixels, or hero desktop variants at 480, 960 and 1440 pixels for each appearance. Zoom opens the original file. Each recording uses the matching Overview screenshot as its poster and error fallback.

Update the image revision only for the views being replaced. If the Overview desktop capture changes, update the homepage social card too. Update the recording revision at the same time as the Overview posters. Run the media inventory and prerender tests before reviewing the tour in a browser.
