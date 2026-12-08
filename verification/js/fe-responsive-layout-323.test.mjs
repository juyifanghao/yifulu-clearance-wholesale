import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const srcRoot = path.join(repoRoot, "clients/admin-web/src");
const stylesRoot = path.join(srcRoot, "styles");

function readCss(relPath) {
  return fs.readFileSync(path.join(stylesRoot, relPath), "utf8");
}

function extractMediaBlock(css, condition) {
  const pattern = condition
    .trim()
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\s+/g, "\\s*");
  const startMatch = new RegExp(`@media\\s*${pattern}\\s*\\{`).exec(css);
  assert.ok(startMatch, `Missing @media ${condition} block`);
  let depth = 0;
  const openIdx = startMatch.index + startMatch[0].length - 1;
  for (let i = openIdx; i < css.length; i += 1) {
    if (css[i] === "{") depth += 1;
    else if (css[i] === "}") {
      depth -= 1;
      if (depth === 0) return css.slice(openIdx + 1, i);
    }
  }
  throw new Error(`Unclosed @media ${condition} block`);
}

function extractRuleBody(css, selectorPattern) {
  const regex = new RegExp(`${selectorPattern}\\s*\\{([^}]*)\\}`, "m");
  const match = regex.exec(css);
  assert.ok(match, `Missing CSS rule matching /${selectorPattern}/`);
  return match[1];
}

test("Issue #323-0: merchant.css loads 08-responsive-layout-guard.css last to override base & legacy breakpoints cleanly", () => {
  const merchantEntry = fs.readFileSync(path.join(srcRoot, "merchant.css"), "utf8");
  const idx07 = merchantEntry.indexOf("07-responsive-and-f2.css");
  const idx08 = merchantEntry.indexOf("08-responsive-layout-guard.css");
  assert.ok(idx07 >= 0 && idx08 > idx07, "merchant.css must import 08-responsive-layout-guard.css after 07-responsive-and-f2.css");

  const storefrontEntry = fs.readFileSync(path.join(srcRoot, "storefront.css"), "utf8");
  assert.match(storefrontEntry, /08-u1-disclosures-responsive\.css/);
});

test("Issue #323-1: merchant dashboard quote/stock/mini-order lists enforce Grid/Flex min-width:0 containment", () => {
  const guardCss = readCss("merchant/08-responsive-layout-guard.css");

  const listGrid = extractRuleBody(guardCss, "\\.dashboard-quote-list,\\s*\\.dashboard-stock-list");
  assert.match(listGrid, /grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  assert.match(listGrid, /min-width:\s*0/);

  const quoteBtn = extractRuleBody(guardCss, "\\.dashboard-quote-list\\s*>\\s*button");
  assert.match(quoteBtn, /width:\s*100%/);
  assert.match(quoteBtn, /max-width:\s*100%/);
  assert.match(quoteBtn, /min-width:\s*0/);
  assert.match(quoteBtn, /overflow:\s*hidden/);
  assert.match(quoteBtn, /grid-template-columns:\s*minmax\(0,\s*1fr\)\s+auto\s+auto/);

  const quoteTitleCell = extractRuleBody(guardCss, "\\.dashboard-quote-list\\s*>\\s*button\\s*>\\s*span:first-child");
  assert.match(quoteTitleCell, /min-width:\s*0/);
  assert.match(quoteTitleCell, /overflow:\s*hidden/);

  const quoteAction = extractRuleBody(guardCss, "\\.dashboard-quote-list\\s+em");
  assert.match(quoteAction, /flex-shrink:\s*0/);
  assert.match(quoteAction, /white-space:\s*nowrap/);

  const stockBtn = extractRuleBody(guardCss, "\\.dashboard-stock-list\\s*>\\s*button");
  assert.match(stockBtn, /width:\s*100%/);
  assert.match(stockBtn, /max-width:\s*100%/);
  assert.match(stockBtn, /min-width:\s*0/);
  assert.match(stockBtn, /overflow:\s*hidden/);

  const stockTitleCell = extractRuleBody(guardCss, "\\.dashboard-stock-list\\s*>\\s*button\\s*>\\s*span:not\\(\\.mp-visual\\)");
  assert.match(stockTitleCell, /min-width:\s*0/);
  assert.match(stockTitleCell, /overflow:\s*hidden/);

  const stockAction = extractRuleBody(guardCss, "\\.dashboard-stock-list\\s+strong");
  assert.match(stockAction, /flex-shrink:\s*0/);
  assert.match(stockAction, /white-space:\s*nowrap/);

  const miniTable = extractRuleBody(guardCss, "\\.dashboard-mini-table");
  assert.match(miniTable, /min-width:\s*0/);
  assert.match(miniTable, /overflow-x:\s*auto/);
});

test("Issue #323-2: 125% scaling (<=1200px) protects topbar logout button, switches KPIs to 2x2, and prevents offers-table text collisions", () => {
  const guardCss = readCss("merchant/08-responsive-layout-guard.css");

  // Topbar must enforce width containment without clipping the absolute .quick-search-dropdown
  const topbar = extractRuleBody(guardCss, "\\.supplier-topbar");
  assert.match(topbar, /min-width:\s*0/);
  assert.match(topbar, /max-width:\s*100%/);
  assert.doesNotMatch(topbar, /overflow:\s*hidden/);

  const breadcrumb = extractRuleBody(guardCss, "\\.supplier-breadcrumb");
  assert.match(breadcrumb, /min-width:\s*0/);
  assert.match(breadcrumb, /overflow:\s*hidden/);

  const actionButtons = extractRuleBody(
    guardCss,
    "\\.supplier-topbar\\s+\\.storefront-jump-link,\\s*\\.supplier-topbar\\s+\\.supplier-status-pill,\\s*\\.supplier-logout-btn",
  );
  assert.match(actionButtons, /flex-shrink:\s*0/);
  assert.match(actionButtons, /white-space:\s*nowrap/);

  // Table horizontal scroll & unspaced spec text wrapping
  const tableWrap = extractRuleBody(guardCss, "\\.supplier-table");
  assert.match(tableWrap, /width:\s*100%/);
  assert.match(tableWrap, /max-width:\s*100%/);
  assert.match(tableWrap, /overflow-x:\s*auto/);

  const cellSpan = extractRuleBody(guardCss, "\\.supplier-table-row\\s*>\\s*span");
  assert.match(cellSpan, /min-width:\s*0/);
  assert.match(cellSpan, /overflow-wrap:\s*anywhere/);
  assert.match(cellSpan, /word-break:\s*break-word/);

  // Explicit table min-widths keep columns readable at 1093px while fitting 1366px (1122px container) without scrollbars
  for (const tableClass of [
    "offers-table",
    "clearance-lots-table",
    "shipping-table",
    "inquiry-table",
    "appointments-table",
    "aftersales-merchant-table",
    "suppliers-manage-table",
    "suppliers-dispatch-table",
    "suppliers-recon-table",
  ]) {
    const body = extractRuleBody(
      guardCss,
      `\\.${tableClass}\\s+\\.supplier-table-head,\\s*\\.${tableClass}\\s+\\.supplier-table-row[^{]*`,
    );
    const minWidthMatch = /min-width:\s*(\d+)px/.exec(body);
    assert.ok(minWidthMatch, `.${tableClass} must declare an explicit min-width for horizontal scrolling`);
    const minWidthPx = Number(minWidthMatch[1]);
    assert.ok(minWidthPx >= 850 && minWidthPx <= 1120, `.${tableClass} min-width=${minWidthPx}px should be in [850, 1120]`);
  }

  // Desktop-sidebar narrow range (1001..1200px) keeps sidebar & drawer backdrop synchronized
  const mqSidebar = extractMediaBlock(guardCss, "(max-width: 1200px) and (min-width: 1001px)");
  const sidebarW = /width:\s*(\d+)px/.exec(extractRuleBody(mqSidebar, "\\.supplier-sidebar"))?.[1];
  const drawerLeft = /left:\s*(\d+)px/.exec(extractRuleBody(mqSidebar, "\\.supplier-drawer-backdrop"))?.[1];
  assert.ok(sidebarW && sidebarW === drawerLeft, `1200px sidebar width (${sidebarW}) must match drawer backdrop left (${drawerLeft})`);

  // @media (max-width: 1200px) handles 1093x614 (1366x768 @ 125% Windows scaling)
  const mq1200 = extractMediaBlock(guardCss, "(max-width: 1200px)");
  const kpi1200 = extractRuleBody(mq1200, "\\.dashboard-action-stats[^{]*");
  assert.match(kpi1200, /grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);

  const bottom1200 = extractRuleBody(mq1200, "\\.dashboard-bottom-grid[^{]*");
  assert.match(bottom1200, /grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);

  const search1200 = extractRuleBody(mq1200, "\\.supplier-topbar\\s+\\.supplier-quick-search\\s+\\.global-search");
  const searchWidth = Number(/width:\s*(\d+)px/.exec(search1200)?.[1] ?? 999);
  assert.ok(searchWidth <= 200, `1200px topbar search width should shrink to <=200px, got ${searchWidth}px`);

  const select1200 = extractRuleBody(mq1200, "\\.supplier-company-select");
  const selectMinWidth = Number(/min-width:\s*(\d+)px/.exec(select1200)?.[1] ?? 999);
  assert.ok(selectMinWidth <= 140, `1200px workspace select min-width should shrink to <=140px, got ${selectMinWidth}px`);

  // @media (max-width: 1000px) stays below 1200px in cascade order so mobile single-column still wins
  const mq1000 = extractMediaBlock(guardCss, "(max-width: 1000px)");
  assert.match(extractRuleBody(mq1000, "\\.dashboard-action-stats[^{]*"), /grid-template-columns:\s*minmax\(0,\s*1fr\)/);
});

test("Issue #323-3: storefront .sf-float-rail hides at <=1420px to prevent overlap at 1366x768 & 1093x614 while preserving 1440x900", () => {
  const baseCss = readCss("storefront/01-base-header-hero.css");
  const railCss = readCss("storefront/06-u1-matrix-and-toolbar.css");
  const respCss = readCss("storefront/08-u1-disclosures-responsive.css");

  const containerBody = extractRuleBody(baseCss, "\\.sf-container");
  const containerMaxW = Number(/max-width:\s*(\d+)px/.exec(containerBody)?.[1]);
  const containerPadX = Number(/padding:\s*0\s+(\d+)px/.exec(containerBody)?.[1]);
  const contentMaxW = containerMaxW - containerPadX * 2;

  const railBody = extractRuleBody(railCss, "\\.sf-float-rail");
  const railRight = Number(/right:\s*(\d+)px/.exec(railBody)?.[1]);
  const railBtnBody = extractRuleBody(railCss, "\\.sf-float-rail-btn");
  const railBtnWidth = Number(/width:\s*(\d+)px/.exec(railBtnBody)?.[1]);
  const railFootprint = railRight + railBtnWidth + 2; // +2px for 1px left+right border

  const gutterAt = (vw) => (vw >= containerMaxW ? (vw - contentMaxW) / 2 : containerPadX);
  assert.ok(gutterAt(1440) >= railFootprint, `1440px right gutter (${gutterAt(1440)}px) must clear rail (${railFootprint}px)`);
  assert.ok(gutterAt(1366) < railFootprint, `1366px right gutter (${gutterAt(1366)}px) overlaps rail (${railFootprint}px)`);
  assert.ok(gutterAt(1093) < railFootprint, `1093px right gutter (${gutterAt(1093)}px) overlaps rail (${railFootprint}px)`);

  const mq1420 = extractMediaBlock(respCss, "(max-width: 1420px)");
  const railHidden = extractRuleBody(mq1420, "\\.sf-float-rail");
  assert.match(railHidden, /display:\s*none/);
});
