# ForgeIQ — UI/UX Guidelines

**Version:** 1.3  
**Status:** Approved design baseline


## 1. Design Direction
ForgeIQ uses a modern enterprise dashboard style: professional, minimal, data-first, and inspired by industrial operations. A supplied dashboard screenshot is a visual reference for layout quality and hierarchy, not a template to copy. Adapt the design to manufacturing workflows and ForgeIQ identity.

## 2. Brand and Visual Language
- Brand: ForgeIQ.
- Tagline: Transforming Manufacturing Data into Intelligent Decisions.
- Personality: precise, reliable, intelligent, industrial, clear.
- Suggested palette: primary blue, slate neutrals, cyan accent; semantic green/success, amber/warning, red/danger, blue/info.
- Use semantic colors consistently and do not rely on color alone to communicate status.

## 3. Theme Requirements
The application must support:
- Light Mode.
- Dark Mode.
- System Preference.

Theme switcher is available from the top navigation or profile/settings. Persist the user's selected preference in browser-local storage for v1 (no cross-device account sync). System mode follows the operating system. Theme changes apply consistently to all pages, tables, dialogs, charts, tooltips, and navigation without losing page state or data.

### Light theme
Light neutral application background, white or near-white surfaces, dark readable text, subtle borders and restrained shadows.

### Dark theme
Dark slate/charcoal backgrounds, differentiated card surfaces, readable light text, visible borders, and chart colors adjusted for contrast. Do not merely invert all colors.

## 4. Layout
### Sidebar
Persistent desktop navigation with ForgeIQ branding, grouped modules, active route indication, and collapsible behavior where appropriate.

Menu structure:
- Dashboard
- Production: Orders, BOM, Production Lines, Line Schedules, Results
- Inventory: Materials, Products, Warehouses, Balances, Transactions
- Quality Control: Inspections, Defects, Defect Categories, Corrective Actions
- Maintenance: Machines, Work Orders, Downtime
- Procurement: Requisitions, Purchase Orders, Suppliers, Goods Receipts
- Employees: Employees, Departments, Shifts
- Reports & Analytics
- AI Assistant
- Settings / Profile

Only show links relevant to the user's permissions, while backend remains authoritative.

### Topbar
Global search where supported, breadcrumbs, notification center, theme selector, and user profile.

### Page structure
Page title and description → breadcrumb → primary action → filters/search → content → pagination or footer actions.

## 5. Dashboard
KPI cards may include:
- Production Achievement.
- Active Purchase Orders and Active Employee Headcount where the user has permission.
- OEE.
- Defect Rate.
- Machine Availability.
- Inventory Value.
- Active Production Orders.

Charts:
- Production trend and target comparison.
- Quality performance and defect analysis.
- Downtime trends.
- Inventory status by warehouse and status bucket: Available, Work in Progress, QC Hold, Quarantined, and Rework.
- Line performance.

Operational panels:
- Recent activities.
- Low-stock alerts based on AVAILABLE unreserved quantity compared with material minimum stock.
- Machine breakdown alerts.
- Quality issues.
- Production delays.

KPI cards show label, value, unit, comparison period if available, trend, and optional icon. Never invent trend values. Inventory Turnover shows N/A with a short explanation in v1. Show selected period, filters, currency (IDR for monetary values), and business timezone (`Asia/Jakarta`) where date boundaries matter.

## 6. Tables and Filters
Tables should support relevant combinations of search, sorting, filters, pagination, row detail, and action menu. Use server-side pagination for large datasets. On small screens, allow horizontal scroll or switch to a compact card presentation. Confirm destructive or irreversible actions.

Filters may include date range, production line, product, department, inventory status, and warehouse. Inventory tables and charts must distinguish usable Available stock from WIP, QC Hold, Quarantined, and Rework quantities. Keep applied filters visible and provide a clear reset action.

## 7. Forms and Dialogs
- Use explicit labels and required indicators.
- Provide helper text and field-level validation.
- Validate numeric ranges and units.
- Preserve user input after fixable server errors.
- Disable duplicate submission while saving.
- Clearly distinguish Save, Submit, Approve, Complete, Cancel, and Delete.
- Use confirmation dialogs for stock adjustments, order cancellation, approvals, completion, and other consequential actions.
- Server remains the source of truth.

## 8. Status Presentation
| Domain | Status | Suggested semantic treatment |
|---|---|---|
| Production | Draft | Neutral |
| Production | Planned | Info |
| Production | In Progress | Blue |
| Production | Completed | Success |
| Production | Cancelled | Danger |
| Production Schedule | Planned | Neutral |
| Production Schedule | Confirmed | Success |
| Production Schedule | Cancelled | Danger |
| Quality | Pending | Warning |
| Quality | Passed | Success |
| Quality | Failed | Danger |
| Quality | Rework Required | Orange/warning |
| Quality | Partially Passed | Info/blue |
| Inventory | Available | Success |
| Inventory | Work in Progress | Neutral/blue |
| Inventory | QC Hold | Warning |
| Inventory | Quarantined | Danger |
| Inventory | Rework | Orange/warning |
| Machine | Operational | Success |
| Machine | Idle | Neutral |
| Machine | Maintenance | Warning |
| Machine | Breakdown | Danger |
| Procurement | Pending Approval | Warning |
| Procurement | Approved | Success |
| Procurement | Rejected | Danger |
| Procurement | Sent | Info |
| Procurement | Partially Received | Warning |
| Procurement | Completed | Success |
| Procurement | Closed Short | Warning |
| Procurement | Cancelled | Danger |
| Maintenance Work Order | Open | Neutral |
| Maintenance Work Order | Approved | Info |
| Maintenance Work Order | In Progress | Warning |
| Maintenance Work Order | Completed | Success |
| Maintenance Work Order | Cancelled | Danger |
| Goods Receipt | Draft | Neutral |
| Goods Receipt | Confirmed | Success |
| Goods Receipt | Cancelled | Danger |

Use text labels and icons in addition to color.

## 9. Charts
Supported visual forms include line, bar, stacked bar, area, pie/donut, and gauge where appropriate. Every chart should have a clear title, units, readable axes, useful tooltip, and accessible textual summary. Support both themes. Provide empty and error states. Clearly label actual versus predicted values; predictions must not look like measured facts.

## 10. Notifications and Feedback
In-app notifications cover low stock, production delay, high defect rate, machine breakdown, maintenance due, and PO updates. Use toast feedback for completed actions, validation feedback for errors, and confirmation dialogs for consequential operations. Avoid noisy notifications.

## 11. Loading, Empty, and Error States
- Loading: skeletons for content structure; avoid unnecessary layout shifts.
- Empty: explain why no records are shown and provide an appropriate next action if permitted.
- Error: concise explanation and retry where safe.
- Partial failure: render available independent sections and identify failed sections.
- Do not show fake KPI values as if they were live data.

## 12. Responsive Design
- Desktop: full sidebar, multi-column KPI and chart layout.
- Tablet: collapsible sidebar and adaptive grids.
- Mobile: compact navigation, stacked cards, touch-friendly controls, simplified tables.
All critical workflows must remain usable on supported screen sizes.

## 13. Accessibility
Target WCAG 2.2 AA where feasible:
- Sufficient contrast in both themes.
- Keyboard navigation and visible focus.
- Labels for form controls.
- Accessible dialog focus management.
- Status communicated without color alone.
- Text alternatives or summaries for charts.
- Respect reduced-motion preferences.

## 14. Reusable Components
Button, Input, Select, DatePicker, Checkbox, Radio, Dialog, Dropdown, Tooltip, Badge, Card, DataTable, Pagination, Tabs, Breadcrumb, Toast, Skeleton, ChartContainer, EmptyState, ErrorState.

## 15. AI Assistant Experience
Provide conversation history, chat area, message input, send action, suggested questions, loading state, and source/context references when available. Example prompts:
- “Summarize production achievement this week.”
- “Which materials are below minimum stock?”
- “What are the most common defects this month?”
- “Which machines recorded the most downtime?”
AI is read-only in v1. Do not present a write action or imply an operational change has occurred.

## 16. UX Acceptance Criteria
Light/Dark/System themes work throughout the product; navigation reflects permissions; key pages share consistent hierarchy; tables and forms are usable; status and KPI meaning is clear; responsive and accessible behavior is considered; AI answers show context and limitations.
