# Commercial homepage assets

The homepage serves its artwork and fonts from the application’s public assets. Brand names and product marks belong to their respective owners.

| Asset | Source |
| --- | --- |
| Studio X OS wordmark, symbols, lockup, and icons | Studio X OS owner-supplied artwork. The public brand package contains its asset index. |
| Google Calendar logo | Unmodified [Google Calendar product artwork](https://www.gstatic.com/images/branding/productlogos/calendar_2020q4/v13/192px.svg). [Google brand guidance](https://about.google/brand-resource-center/products-and-services/). |
| Gmail logo | Unmodified [Gmail product artwork](https://fonts.gstatic.com/s/i/productlogos/gmail_2020q4/v8/192px.svg). [Google brand guidance](https://about.google/brand-resource-center/products-and-services/). |
| WhatsApp logo | The original 2026 green digital glyph from the [WhatsApp Brand Resource Center](https://www.meta.com/brand/resources/whatsapp/whatsapp-brand/). |
| Inter, Manrope and Urbanist | The public `assets/fonts` folder contains the bundled SIL Open Font Licenses. |
| Studio X OS screenshots | Original Chromium captures of the signed-in sample studio and client pages from build `5abf898`, stored in `public/assets/studio-x-os/screens/home-20261215/`. The sample workspace uses fictional people, projects and payments. |
| Overview walkthrough | Silent 786 × 1704 H.264 recording of the same phone workspace. The existing Studio X OS sign-in logo opens the clip, followed by a scroll to Studio pulse and a change from 7 days to 8 weeks. |
| Phone hardware | The supplied front frame and back artwork are documented in the [device asset notes](../public/assets/studio-x-os/devices/README.md). |

## Capture set

Each filename begins with the corresponding key in [homeScreens.js](../src/saas/homeScreens.js). The suffix names the device. A `-dark` segment identifies dark mode. All 36 screens have separate desktop (1440 × 900 at 1.5x), tablet (820 × 1180 at 1.5x) and phone (393 × 852 at 2x) captures. The public invoice uses the document's own styling, resulting in 213 unique WebP files. The opening shows only the signed-in workspace. Images embedded in actual client documents remain part of their screenshots.

The opening uses smaller WebP versions of those same captures from `public/assets/studio-x-os/screens/home-opening-20261215/`. When refreshing the five opening captures, regenerate the matching phone previews at 256 and 480px wide and tablet previews at 320 and 560px wide. The lightbox opens the original captures so readers can still zoom in. The homepage preload and its first screenshot share their image sizes in [homeScreens.js](../src/saas/homeScreens.js).
