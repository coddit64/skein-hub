export type SkillCatalogEntry = {
  id: string;
  name: string;
  title: string;
  description: string;
  category: string;
  source: string;
  license: string;
  author: string;
  body: string;
  files: { path: string; content: string }[];
};
