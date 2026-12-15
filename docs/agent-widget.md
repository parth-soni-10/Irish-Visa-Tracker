# Education Agent Embed Widget

Agents can embed the Irish Visa Decision Tracker search on their site with a single script tag.

## Quick Start

```html
<div id="ivt-widget"></div>
<script src="https://irishvisaupdatetracker.pages.dev/assets/widget/ivt-widget.js" data-ivt-widget></script>
```

## Configuration

Add `data-` attributes to the script tag:

| Attribute | Description | Default |
|-----------|-------------|---------|
| `data-container` | Element ID to inject into | `ivt-widget` |
| `data-theme` | `light` or `dark` | `light` |
| `data-office` | Pre-select office (`new-delhi`, `beijing`, etc.) | All offices |
| `data-lang` | UI language (`en`) | `en` |
| `data-brand` | Your agency name (shown in widget) | — |
| `data-utm-source` | UTM source for tracking | `widget` |
| `data-utm-campaign` | UTM campaign name | `agent_widget` |
| `data-height` | Minimum iframe height | `420px` |

## Example: Pre-filled for New Delhi Study visas

```html
<div id="ivt-widget"></div>
<script src="https://irishvisaupdatetracker.pages.dev/assets/widget/ivt-widget.js"
        data-ivt-widget
        data-office="new-delhi"
        data-brand="ABC Education Consultants"
        data-utm-campaign="abc_study_visa"
        data-height="500px"></script>
```

## Manual Initialisation

```js
IVTWidget.create({
  containerId: 'my-widget',
  theme: 'dark',
  office: 'beijing',
  brand: 'My Agency',
  utmCampaign: 'summer_2026'
});
```

## Styling

The widget renders in an iframe. You can control the container size:

```css
#ivt-widget { max-width: 480px; margin: 1rem auto; }
@media (max-width: 480px) { #ivt-widget { max-width: 100%; } }
```

## Privacy

- No cookies set by the widget
- No personal data collected until the applicant submits a search
- All searches go directly to the tracker (same as visiting the site)
- Agent branding is passed via URL parameter only

## Support

Questions? See <https://irishvisaupdatetracker.pages.dev/contact> or email the tracker maintainer.