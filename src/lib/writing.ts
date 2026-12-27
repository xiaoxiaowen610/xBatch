import { draftTitle, plainText } from './drafts';
import type { Draft, Material } from '../types';

export const templates = {
  教程: ['前置条件', '操作步骤', '验证结果'],
  踩坑: ['错误现象', '原因', '解决步骤'],
  开源项目: ['适合谁', '快速上手', '仓库链接'],
  提示词: ['使用场景', '提示词原文', '输出示例'],
  福利: ['适用条件与费用', '官方领取链接', '核验日期与截止时间'],
  测评: ['测试环境', '实测结果', '适用边界'],
  个人观点: ['依据', '反例', '我的建议'],
  多帖整合: ['共同点与出处', '不同说法', '我的实测'],
  开发日志: ['今天做了什么', '验证方法', '下一步'],
};

export const angles = {
  结果: '实际测得的结果和对照数据',
  步骤: '从准备到复现的操作步骤',
  反例: '一次失败的尝试和原因',
  适用边界: '什么情况下不建议照搬',
};

export function buildTemplate(
  kind: Draft['kind'], template: keyof typeof templates, lead: string, fields: Record<string, string>, keepGaps: boolean,
) {
  const parts = [lead.trim()];
  for (const label of templates[template]) {
    const value = fields[label]?.trim();
    if (!value && !keepGaps) continue;
    const content = value || '[待补]';
    parts.push(kind === 'long' ? `## ${label}\n\n${content}` : `${label}\n${content}`);
  }
  return parts.filter(Boolean).join('\n\n');
}

export function buildAngle(draft: Draft, selection: string, angle: keyof typeof angles, detail: string) {
  const [content, ...refs] = draft.body.split('\n\n参考出处\n');
  const lead = selection.trim() || plainText(content).split('\n').find((line) => line.trim()) || draftTitle(draft);
  const insight = detail.trim() || `[待补] ${angles[angle]}`;
  const sources = refs.length && !selection.includes('参考出处\n') ? `参考出处\n${refs.join('\n\n参考出处\n')}` : '';
  return [lead, insight, sources].filter(Boolean).join('\n\n');
}

export interface Suggestion {
  label: string;
  reason: string;
  original: string;
  replacement?: string;
}

export function checkDraft(draft: Draft, materials: Material[], recent: Draft[]): Suggestion[] {
  const result: Suggestion[] = [];
  const body = draft.body.trim().split('\n\n参考出处\n')[0];
  if (!body) return [{ label: '正文', original: '', reason: '先写下一个发现，再检查这条稿件。' }];
  const opening = body.split('\n')[0];
  const context = draft.topic.trim() || draft.title.trim();
  const withoutPrefix = opening.replace(/^(接上(?:条|篇|次)|如上所述|如前所述|上次说到|接着昨天)[，。,\s]*/, '');
  if (withoutPrefix !== opening) {
    result.push({
      label: '开头缺少背景', original: opening, reason: '新读者可能没看过上一篇，先点明选题。',
      replacement: `${context || '[待补] 选题'}\n${withoutPrefix}`.trim(),
    });
  }
  const filler = body.match(/(?:众所周知|毫无疑问|值得一提的是|总而言之|综上所述)[，,：:\s]*/);
  if (filler && filler[0] !== body) {
    result.push({ label: '表达', original: filler[0], reason: '删掉套话，让自己的观察先出现。', replacement: '' });
  }
  if (/教程|操作方法|手把手|步骤/.test(body + draft.title) && !/(\d+[.、)]|第一步|首先|先.{1,30}再|^- )/m.test(body)) {
    result.push({ label: '步骤', original: opening, reason: '给一个可以照做的步骤，说明如何验证结果。' });
  }
  if (/\[待[^\]]*\]|【待[^】]*】|在这里输入/.test(body)) {
    result.push({ label: '待补内容', original: '', reason: '正文还有待补项。发布前补上实测或移除占位文字。' });
  }
  if (/(如图|下图|附图|见截图)/.test(body) && !draft.assetIds.length) {
    result.push({ label: '缺少配图', original: '', reason: '正文提到了配图，请附上对应截图。' });
  }
  const linked = materials.filter((item) => item.url && !draft.body.includes(item.url)
    && (body.includes(item.title) || (item.body.length >= 12 && body.includes(item.body.slice(0, 12)))));
  if (linked.length || (/(据报道|来源|官方公告|项目地址|仓库链接|原帖)/.test(body) && !/https?:\/\//i.test(draft.body))) {
    result.push({ label: '缺少出处', original: '', reason: '补上引用的作者和原文链接。', replacement: linked.length
      ? linked.map((item) => `${item.author || item.source} ${item.url}`).join('\n') : undefined });
  }
  if (/\d+(?:\.\d+)?\s*(?:%|％|倍|秒|分钟|美元|元|条)/.test(body) && !/实测|测试环境|https?:\/\//.test(draft.body)) {
    result.push({ label: '核实数字', original: '', reason: '数字缺少上下文。注明测量条件、采集时间或来源。' });
  }
  const quoted = materials.find((item) => item.url && item.body.trim().length >= 24 && body.includes(item.body.trim().slice(0, 24)));
  if (quoted) result.push({ label: '复述较多', original: quoted.body.trim().slice(0, 24), reason: `与「${quoted.title}」有连续相同内容，补充个人判断或反例。` });
  const compact = (value: string) => plainText(value).replace(/\s+/g, '').toLowerCase();
  const start = compact(body).slice(0, 32);
  const match = recent.filter((item) => item.id !== draft.id).slice(0, 30).find((item) => {
    const other = compact(item.body);
    return other === compact(body) || (start.length >= 16 && other.startsWith(start));
  });
  if (match) result.push({ label: '相似稿件', original: opening, reason: `与近期稿件「${draftTitle(match)}」相同或开头相近，考虑换个角度。` });
  return result;
}
