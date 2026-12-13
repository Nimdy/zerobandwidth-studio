/** Legacy root/API template reader DTOs. New UI uses workflow-catalog-types. */

export interface TemplateSummary {
  id: string;
  nodeCount: number;
  types: string[];
  updatedAt: string;
}

export interface TemplateDetail extends TemplateSummary {
  workflow: Record<string, unknown>;
}
