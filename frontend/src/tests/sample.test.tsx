import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from '../App';

describe('frontend sample test', () => {
  it('renders the login page when unauthenticated', () => {
    render(<App />);
    expect(screen.getByRole('heading', { name: /roadops rfi management/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /sign in/i })).toBeInTheDocument();
  });
});
