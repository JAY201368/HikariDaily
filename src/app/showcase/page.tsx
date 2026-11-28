import type { Metadata } from 'next';
import { Showcase } from '@/components/showcase/showcase';

export const metadata: Metadata = {
  title: '逐光日刊 · 功能与交互展示',
  description: '翻阅三轨摄影天气日报，体验折报入包、单页或对开手册与拍摄计划本，了解 LangGraph 后端与模型服务如何支撑共享日刊。',
};

export default function ShowcasePage() { return <Showcase />; }
