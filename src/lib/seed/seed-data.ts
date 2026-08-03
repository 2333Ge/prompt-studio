import type { ExportBundle } from "@/types";

const T = "2026-03-26T00:00:00.000Z";

const PROMPT_CONTENT = `请你画一张极其平凡无奇的iPhone自拍照，没有明确的主题或构图感--就像是随手一拍的快照。照片略带运动模糊，阳光或店内灯光不均导致轻微曝光过度。角度尴尬、构图混乱，整体呈现出一种刻意的平庸感-就像是从口袋里拿手机时不小心拍到的一张自拍。 主角是{{subject}}，旁边是{{companion}}。`;

const SCHEMA_FIELDS = {
  subject: {
    type: "text" as const,
    title: "主角",
    required: true,
    default: "特朗普",
  },
  companion: {
    type: "text" as const,
    title: "旁边",
    required: true,
    default: "高市早苗",
  },
};

/** 首次打开时预埋的示例数据（仅一条） */
export const SEED_BUNDLE: ExportBundle = {
  version: 2,
  exportedAt: T,
  categories: [
    { id: "seed-cat-image", name: "生图", createdAt: T, updatedAt: T },
  ],
  tags: [
    { id: "seed-tag-chatgpt", name: "chatgpt", createdAt: T },
  ],
  variableSchemas: [
    {
      id: "seed-schema-selfie",
      name: "自拍场景",
      fields: SCHEMA_FIELDS,
      createdAt: T,
      updatedAt: T,
    },
  ],
  prompts: [
    {
      id: "seed-prompt-selfie",
      title: "平凡 iPhone 自拍",
      content: PROMPT_CONTENT,
      notes: "随手自拍风格生图",
      categoryId: "seed-cat-image",
      rating: 4,
      isFavorite: true,
      isPrivate: false,
      schemaId: "seed-schema-selfie",
      currentVersionId: "seed-ver-selfie-1",
      mediaRefs: [],
      variableValues: {
        subject: "特朗普",
        companion: "高市早苗",
      },
      createdAt: T,
      updatedAt: T,
      lastUsedAt: null,
    },
  ],
  promptTags: [
    { id: "seed-pt-1", promptId: "seed-prompt-selfie", tagId: "seed-tag-chatgpt" },
  ],
  versions: [
    {
      id: "seed-ver-selfie-1",
      promptId: "seed-prompt-selfie",
      content: PROMPT_CONTENT,
      schemaSnapshot: JSON.stringify(SCHEMA_FIELDS),
      note: "初始版本，主角/旁边使用变量表单",
      createdAt: T,
    },
  ],
  results: [],
};
