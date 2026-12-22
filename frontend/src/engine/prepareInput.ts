import { claudeCodeJsonlToTranscript, isClaudeCodeJsonl } from './readers/claudeCodeJsonl.ts'

export interface PreparedInput {
  text: string
  format: 'claude-code-jsonl' | 'text'
}

/** Puts a reader in front of the engine: Claude Code sessions become a transcript, anything else passes through unchanged. */
export const prepareInput = (text: string): PreparedInput => {
  if (isClaudeCodeJsonl(text)) return { text: claudeCodeJsonlToTranscript(text).transcript, format: 'claude-code-jsonl' }
  return { text, format: 'text' }
}
