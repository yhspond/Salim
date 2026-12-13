// Claude AI 인식 (선택 기능). 사용자가 켰을 때만, 고른 사진 1장을 Anthropic API로 보냅니다.
// API 키는 이 기기(IndexedDB)에만 저장되고, 요청은 api.anthropic.com 으로만 갑니다.
import { Anthropic } from '../vendor/anthropic/sdk.mjs';
import { loadImage } from './recognize.js';
export { AI_MODELS, DEFAULT_MODEL } from './dict.js';



async function photoBase64(file) {
  const c = await loadImage(file, 1024); // 1024px로 줄여 토큰(비용) 절약
  const url = c.toDataURL('image/jpeg', 0.85);
  return url.slice(url.indexOf(',') + 1);
}

export async function analyzeWithClaude(file, { apiKey, model, categories, units }) {
  const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 1, timeout: 60_000 });
  const catNames = categories.map(c => c.name);
  const schema = {
    type: 'object',
    additionalProperties: false,
    required: ['name', 'brand', 'category', 'new_category', 'detail', 'unit', 'size', 'quantity', 'consumable', 'note'],
    properties: {
      name: { type: 'string', description: '집에서 부를 짧은 물품 이름 (예: 주방세제, 야상 재킷)' },
      brand: { type: 'string', description: '브랜드/제조사. 모르면 빈 문자열' },
      category: { type: 'string', enum: catNames, description: '가장 알맞은 기존 카테고리' },
      new_category: { type: 'string', description: '기존 카테고리 중 맞는 게 없으면 새 카테고리 이름 제안(짧게), 맞는 게 있으면 빈 문자열' },
      detail: { type: 'string', description: '세부 종류·특징 (예: 레몬향, 베이지 면 소재)' },
      unit: { type: 'string', enum: units, description: '수량을 세는 단위' },
      size: { type: 'string', description: '용량/규격 (예: 750ml, 30롤, L 사이즈). 없으면 빈 문자열' },
      quantity: { type: 'integer', description: '사진에 보이는 개수 (기본 1)' },
      consumable: { type: 'boolean', description: '다 쓰면 다시 사야 하는 소모품이면 true (세제, 휴지, 식품 등), 옷·가전·가구처럼 오래 쓰는 물건이면 false' },
      note: { type: 'string', description: '보관·사용 팁 등 짧은 메모. 없으면 빈 문자열' },
    },
  };
  const isHaiku = model.startsWith('claude-haiku');
  const params = {
    model,
    max_tokens: 16000,
    output_config: { effort: 'low', format: { type: 'json_schema', schema } },
    system: '당신은 가정용 물품 재고 정리를 돕습니다. 사진 속 물품을 식별해 한국어로 답하세요. 제품명·브랜드는 포장에 보이는 표기를 우선하고, 추측이면 일반 명칭을 쓰세요.',
    messages: [{
      role: 'user',
      content: [
        { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: await photoBase64(file) } },
        { type: 'text', text: '이 물품을 재고 목록에 등록하려고 해요. 정보를 채워주세요.' },
      ],
    }],
  };
  let res;
  try {
    res = isHaiku
      ? await client.messages.create(params)
      : await client.beta.messages.create({ ...params, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' });
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) throw new Error('API 키가 올바르지 않아요');
    if (e instanceof Anthropic.PermissionDeniedError) throw new Error('이 키로는 해당 모델을 쓸 수 없어요');
    if (e instanceof Anthropic.RateLimitError) throw new Error('요청이 많아요. 잠시 후 다시 시도해주세요');
    if (e instanceof Anthropic.APIConnectionError) throw new Error('인터넷 연결을 확인해주세요');
    if (e instanceof Anthropic.APIError && /credit|balance|billing/i.test(e.message)) throw new Error('API 크레딧이 부족해요 (Console에서 충전)');
    if (e instanceof Anthropic.APIError) throw new Error(`AI 오류 (${e.status ?? '?'})`);
    throw e;
  }
  if (res.stop_reason === 'refusal') throw new Error('AI가 이 사진은 분석하지 않았어요');
  if (res.stop_reason === 'max_tokens') throw new Error('AI 응답이 잘렸어요. 다시 시도해주세요');
  const text = res.content.filter(b => b.type === 'text').map(b => b.text).join('');
  const out = JSON.parse(text);
  if (typeof out.name !== 'string' || !catNames.includes(out.category)) throw new Error('AI 응답 형식이 올바르지 않아요');
  return out;
}
