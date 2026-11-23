import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ChatInputBar } from './ChatInputBar';
import type { DocumentAttachment } from '../../types/chat.types';

const file = new File(['این یک متن است'], 'درس.txt', { type: 'text/plain' });
const documentAttachment: DocumentAttachment = { id: 'local-1', file, status: 'pending' };

function renderInput() {
  const onPickFile = vi.fn();
  const onFileSelect = vi.fn();
  const onRemoveDocument = vi.fn();
  const props: React.ComponentProps<typeof ChatInputBar> = {
    attachments: [], documentAttachments: [documentAttachment], onRemoveDocument,
    onRetryUpload: vi.fn(), onRemoveAttachment: vi.fn(),
    isRecording: false, isSending: false, shouldShowSendAction: true, canSendMessage: true,
    inputValue: '', onInputChange: vi.fn(), onSendMessage: vi.fn(), onStopResponse: vi.fn(),
    onStartRecording: vi.fn(), onConfirmRecording: vi.fn(), onCancelRecording: vi.fn(),
    attachmentMenuOpen: true, onToggleAttachmentMenu: vi.fn(),
    onPickImage: vi.fn(), onPickCamera: vi.fn(), onPickFile,
    cameraInputRef: React.createRef<HTMLInputElement>(), imageInputRef: React.createRef<HTMLInputElement>(),
    fileInputRef: React.createRef<HTMLInputElement>(), imageAccept: 'image/jpeg',
    onImageSelect: vi.fn(), onFileSelect,
    messageInputRef: React.createRef<HTMLTextAreaElement>(), attachmentBoxRef: React.createRef<HTMLDivElement>(),
    inputAreaRef: React.createRef<HTMLElement>(), setIsMobileKeyboardOpen: vi.fn(),
    keyboardDismissedWhileFocusedRef: { current: false }, showStarterTools: false,
    starterTools: [], onOpenStarterIdeas: vi.fn()
  };
  const rendered = render(<ChatInputBar {...props} />);
  return { ...rendered, onPickFile, onFileSelect, onRemoveDocument };
}

describe('chat document attachment control', () => {
  it('offers an enabled file menu item, accepts selection, and removes a draft file', () => {
    const { container, onPickFile, onFileSelect, onRemoveDocument } = renderInput();
    const item = screen.getByRole('menuitem', { name: /افزودن فایل/ });
    expect(item).not.toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(item);
    expect(onPickFile).toHaveBeenCalledOnce();
    const input = container.querySelector('input[type="file"][accept^=".pdf"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [file] } });
    expect(onFileSelect).toHaveBeenCalledOnce();
    expect(screen.getByText('درس.txt')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'حذف فایل درس.txt' }));
    expect(onRemoveDocument).toHaveBeenCalledWith('local-1');
  });
});
