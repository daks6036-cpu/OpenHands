import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { server } from "#/mocks/node";
import HealthCheckPage from "#/routes/health-check";

const model = vi.hoisted(() => ({ isConfigured: true, isLoading: false }));
vi.mock("#/hooks/use-llm-configured", () => ({
  useLlmConfigured: () => ({ ...model }),
}));

const renderPage = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <HealthCheckPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );

describe("System check", () => {
  beforeEach(() => {
    model.isConfigured = true;
    server.use(
      // The real Agent Server says nothing about a model key here.
      http.get("*/server_info", () => HttpResponse.json({ version: "1.66.0" })),
      http.get("*/evercode/api/accounts/oauth", () =>
        HttpResponse.json({ google: false, apple: false }),
      ),
    );
  });

  it("does not report a failure when chats have a model", async () => {
    renderPage();
    expect(await screen.findByText("usable, with notes")).toBeInTheDocument();
    expect(screen.getByTestId("health-llm")).toHaveTextContent("ok");
    expect(screen.getByText("0 failed")).toBeInTheDocument();
    // One line for the server, and it is not still "running".
    expect(screen.getAllByTestId("health-server")).toHaveLength(1);
    expect(screen.getByTestId("health-server")).toHaveTextContent("1.66.0");
  });

  it("says where to get a model when there is none", async () => {
    model.isConfigured = false;
    renderPage();
    await waitFor(() =>
      expect(screen.getByText("action needed")).toBeInTheDocument(),
    );
    expect(screen.getByTestId("health-llm")).toHaveTextContent(
      /failed.*Providers page/,
    );
  });
});
