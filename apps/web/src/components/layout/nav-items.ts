export interface NavItem {
  to: string;
  label: string;
}

/** 導覽五項（設計系統 §7.1）；順序與原型一致 */
export const NAV_ITEMS: NavItem[] = [
  { to: '/', label: '書架' },
  { to: '/text', label: '原文' },
  { to: '/persons', label: '人物' },
  { to: '/allusions', label: '典故' },
  { to: '/ask', label: '問答' },
];
