import { createRouter, createWebHistory } from 'vue-router';
import type { RouteRecordRaw } from 'vue-router';

const routes: RouteRecordRaw[] = [
  // 首頁就是問答（2026-11-30 產品調整）：本站核心是「帶出處的大模型問答」，
  // 首頁承載核心閉環——提問 → 附出處的回答 → 回原文查證。
  { path: '/', name: 'ask', component: () => import('../pages/AskPage.vue') },
  // 預填問題的入口（出處跳轉、劃詞問、人物／典故頁的「問這一則」都走這裡）。
  { path: '/ask/:question?', name: 'ask-question', component: () => import('../pages/AskPage.vue') },
  // 原「書架」頁降為二級探索頁，路由從 `/` 移到 `/explore`。
  { path: '/explore', name: 'explore', component: () => import('../pages/ShelfPage.vue') },
  { path: '/text/:chapter?/:passageId?', name: 'text', component: () => import('../pages/TextPage.vue') },
  { path: '/persons/:id?', name: 'persons', component: () => import('../pages/PersonsPage.vue') },
  { path: '/allusions/:id?', name: 'allusions', component: () => import('../pages/AllusionsPage.vue') },
  { path: '/about', name: 'about', component: () => import('../pages/AboutPage.vue') },
  { path: '/:pathMatch(.*)*', name: 'not-found', component: () => import('../pages/NotFoundPage.vue') },
];

export const router = createRouter({
  history: createWebHistory(),
  routes,
  scrollBehavior(to, _from, savedPosition) {
    if (savedPosition !== null) return savedPosition;
    if (to.hash !== '') return { el: to.hash, behavior: 'smooth' };
    return { top: 0 };
  },
});
