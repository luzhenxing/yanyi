import { createRouter, createWebHistory } from 'vue-router';
import type { RouteRecordRaw } from 'vue-router';

const routes: RouteRecordRaw[] = [
  { path: '/', name: 'shelf', component: () => import('../pages/ShelfPage.vue') },
  { path: '/text/:chapter?/:passageId?', name: 'text', component: () => import('../pages/TextPage.vue') },
  { path: '/persons/:id?', name: 'persons', component: () => import('../pages/PersonsPage.vue') },
  { path: '/allusions/:id?', name: 'allusions', component: () => import('../pages/AllusionsPage.vue') },
  { path: '/ask/:question?', name: 'ask', component: () => import('../pages/AskPage.vue') },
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
