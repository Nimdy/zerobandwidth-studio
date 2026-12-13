"use client";

import { Button } from "@/components/ui/primitives";

/** The browser's own print dialog: Print to PDF is the export. One page per nine panels, landscape. */
export function StoryboardSheetPrintButton() {
  return (
    <Button variant="primary" size="sm" onClick={() => window.print()} title="Print, or save as PDF, one landscape page per nine panels">
      🖨 Print the sheet
    </Button>
  );
}
