export function buildReadQueueCardCropPrompt(): string {
  return [
    `This image is a zoomed crop of one return-queue card.`,
    `Read the exact RMA ticket ID badge (such as RMA-XXXX, paying strict attention to every letter and digit like 2 vs Z or 8 vs 5) and the text inside the action button.`,
    `Reply ONLY in valid JSON:`,
    `{"ticket_id":"<exact_id>","button_text":"<button_label>"}`,
  ].join(" ");
}

export function buildReadSingleButtonCropPrompt(): string {
  return [
    `This image is a zoomed crop of a single UI button.`,
    `Read the exact visible label text printed inside the button.`,
    `Reply ONLY in valid JSON:`,
    `{"button_text":"<exact_label>"}`,
  ].join(" ");
}

export function buildDirectBBoxDiagnosticPrompt(ticketId: string): string {
  return [
    `Inspect this full desktop screenshot.`,
    `Locate the clickable "Inspect Ticket" button belonging to ticket "${ticketId}" and return its [x1, y1, x2, y2] bounding box (0-1000 scale).`,
    `Reply ONLY in valid JSON:`,
    `{"ticket_id":"${ticketId}","bbox_2d":[x1,y1,x2,y2]}`,
  ].join(" ");
}

export function buildConfirmCommitBannerPrompt(ticketId: string, disposition: string): string {
  return [
    `Inspect this screenshot and verify whether a green RETURN COMMITTED confirmation panel is displayed, and read the committed ticket ID and disposition shown on screen.`,
    `Reply ONLY in valid JSON:`,
    `{"committed":true,"visible_ticket_id":"<id>","visible_disposition":"<disposition>","banner_text":"<summary>"}`,
  ].join(" ");
}
