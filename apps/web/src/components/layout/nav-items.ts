export interface NavItem {
  to: string;
  label: string;
}

/**
 * 導覽五項（設計系統 §7.1）。
 *
 * 2026-11-30：「問答」提到第一位。問答是本站的主要功能（回答附出處、
 * 沒依據會直說），但原本排在最後、和其他項長得一樣，第一眼看不出來；
 * 這裡只調整順序，樣式仍依 §7.1 五項同款。
 */
export const NAV_ITEMS: NavItem[] = [
  { to: '/ask', label: '問答' },
  { to: '/', label: '書架' },
  { to: '/text', label: '原文' },
  { to: '/persons', label: '人物' },
  { to: '/allusions', label: '典故' },
];
