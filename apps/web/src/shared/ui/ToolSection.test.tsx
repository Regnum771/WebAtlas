import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ToolSection } from './ToolSection';

describe('ToolSection', () => {
  it('is a group named by its heading', () => {
    render(<ToolSection title="Vẽ vùng"><p>nội dung</p></ToolSection>);
    expect(screen.getByRole('heading', { name: 'Vẽ vùng', level: 3 })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Vẽ vùng' })).toHaveTextContent('nội dung');
  });

  it('renders the actions row', () => {
    render(<ToolSection title="Thêm lớp WMS" actions={<button type="button">Thêm</button>} />);
    expect(screen.getByRole('button', { name: 'Thêm' })).toBeInTheDocument();
  });

  it('is a labelled group when it has no visible title', () => {
    render(<ToolSection label="Phân tích"><span>x</span></ToolSection>);
    expect(screen.queryByRole('heading')).toBeNull();
    expect(screen.getByRole('group', { name: 'Phân tích' })).toBeInTheDocument();
  });
});
