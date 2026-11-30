export interface NavItem {
  to: string;
  label: string;
  /**
   * 額外的激活前綴：本項除了 `to` 本身，路徑以這些前綴開頭時也算激活。
   * 「問答」指向首頁 `/`，但 `/ask/<問題>` 也是問答，故一併算激活。
   */
  match?: string[];
}

/**
 * 導覽五項（設計系統 §7.1）。
 *
 * 2026-11-30：問答搬到首頁（`/`），原「書架」頁降為二級探索頁（`/explore`）。
 * 問答是本站唯一不可替代的能力，導覽第一項指向它；樣式仍依 §7.1 五項同款。
 */
export const NAV_ITEMS: NavItem[] = [
  { to: '/', label: '問答', match: ['/ask'] },
  { to: '/explore', label: '探索' },
  { to: '/text', label: '原文' },
  { to: '/persons', label: '人物' },
  { to: '/allusions', label: '典故' },
];
