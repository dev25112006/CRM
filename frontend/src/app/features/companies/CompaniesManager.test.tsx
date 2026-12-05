import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { crmApiFetch } from '../../../lib/api-client';
import CompaniesManager from './CompaniesManager';

vi.mock('../../../lib/api-client', () => ({ crmApiFetch: vi.fn() }));
vi.mock('../../components/WorkspaceModuleAccess', () => ({ useWorkspaceModuleAccess: () => ['companies', 'contacts', 'deals', 'activities', 'tasks'] }));

afterEach(cleanup);

function jsonResponse(payload: unknown, ok = true) {
  return { ok, json: async () => payload } as Response;
}

describe('CompaniesManager', () => {
  it('loads workspace companies and creates a company with the supported CRM fields', async () => {
    const api = vi.mocked(crmApiFetch);
    const company = { id: 'co_1', name: 'Northstar Labs', industry: 'Technology', website: 'https://northstar.example', phone: '+1 415 555 0134', owner: 'Maya', ownerUserId: 'user-1', status: 'prospect', employeeCount: null, annualRevenue: null, contactsCount: 0, dealsCount: 0, tags: [], customFields: {}, createdAt: '2026-11-20T10:00:00.000Z' };
    let created = false;
    api.mockImplementation(async (path, init) => {
      if (path === '/companies/summary') return jsonResponse({ data: { total: created ? 1 : 0, customers: 0, prospects: created ? 1 : 0, opportunities: 0, openPipelineValue: '0' } });
      if (path === '/companies' && init?.method === 'POST') { created = true; return jsonResponse({ data: { id: 'co_1' } }); }
      if (path.startsWith('/companies?')) return jsonResponse({ data: created ? [company] : [], meta: { total: created ? 1 : 0, totalPages: created ? 1 : 0 } });
      return jsonResponse({ data: [], meta: { total: 0, totalPages: 0 } });
    });

    render(<CompaniesManager />);
    expect(await screen.findByText('No companies yet. Add your first company to get started.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '＋ Add company' }));
    fireEvent.change(screen.getByLabelText(/Company name/), { target: { value: 'Northstar Labs' } });
    fireEvent.change(screen.getByLabelText('Industry'), { target: { value: 'Technology' } });
    fireEvent.change(screen.getByLabelText('Website'), { target: { value: 'https://northstar.example' } });
    fireEvent.change(screen.getByLabelText('Phone'), { target: { value: '+1 415 555 0134' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create company' }));

    await waitFor(() => expect(api).toHaveBeenCalledWith('/companies', expect.objectContaining({
      method: 'POST',
      body: expect.stringContaining('"name":"Northstar Labs"'),
    })));
    expect(await screen.findByRole('status')).toHaveTextContent('Company created.');
    expect(await screen.findByRole('button', { name: /Northstar Labs/ })).toBeInTheDocument();
  });

  it('opens the company profile with related-record tabs', async () => {
    const api = vi.mocked(crmApiFetch);
    const company = { id: 'co_1', name: 'Northstar Labs', industry: 'Technology', website: null, phone: null, owner: 'Maya', ownerUserId: 'user-1', status: 'prospect', employeeCount: null, annualRevenue: null, contactsCount: 0, dealsCount: 0, tags: [], customFields: {}, createdAt: '2026-11-20T10:00:00.000Z' };
    api.mockImplementation(async (path) => path === '/companies/summary'
      ? jsonResponse({ data: { total: 1, customers: 0, prospects: 1, opportunities: 0, openPipelineValue: '0' } })
      : path.startsWith('/companies?')
        ? jsonResponse({ data: [company], meta: { total: 1, totalPages: 1 } })
        : jsonResponse({ data: [], meta: { total: 0, totalPages: 0 } }));

    render(<CompaniesManager />);
    fireEvent.click(await screen.findByRole('button', { name: /Northstar Labs/ }));
    expect(await screen.findByRole('dialog', { name: 'Northstar Labs' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Contacts (0)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Deals (0)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Activities' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tasks' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Notes' })).toBeInTheDocument();
  });
});
