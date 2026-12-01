import type { AgentEvidenceItem, AgentFinalReport, ChatMessage, ContentSection } from '../../types';
import { splitContentByPromQL } from '../../utils/promqlParser';

export type EvidenceItem =
  | { kind: 'report'; key: string; messageIndex: number; report: AgentFinalReport }
  | { kind: 'panel'; key: string; messageIndex: number; section: ContentSection }
  | { kind: 'citations'; key: string; messageIndex: number; evidence: AgentEvidenceItem[] };

/**
 * Derives the evidence canvas from the session's own messages. Nothing is
 * stored separately: a follow-up appends a message and the earlier items keep
 * their keys, so the canvas cannot drift from the transcript.
 */
export function deriveEvidence(messages: ChatMessage[]): EvidenceItem[] {
  const items: EvidenceItem[] = [];

  messages.forEach((message, messageIndex) => {
    if (message.role !== 'assistant') {
      return;
    }

    if (message.finalReport) {
      items.push({
        kind: 'report',
        key: `report:${messageIndex}:0`,
        messageIndex,
        report: message.finalReport,
      });
    }

    if (message.content) {
      const sections = splitContentByPromQL(message.content);
      sections.forEach((section, sectionIndex) => {
        if (section.query) {
          items.push({
            kind: 'panel',
            key: `panel:${messageIndex}:${sectionIndex}`,
            messageIndex,
            section,
          });
        }
      });
    }

    if (message.evidence && message.evidence.length > 0) {
      items.push({
        kind: 'citations',
        key: `citations:${messageIndex}:0`,
        messageIndex,
        evidence: message.evidence,
      });
    }
  });

  return items;
}
