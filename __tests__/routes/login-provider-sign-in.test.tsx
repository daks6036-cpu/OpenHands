import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { server } from "#/mocks/node";
import LoginPage from "#/routes/login";
import {
  clearLocalVault,
  getAccount,
  getAccountToken,
  getSession,
} from "#/utils/local-vault";

const API = "*/evercode/api";
const ACCOUNT = {
  id: "account-1",
  email: "ada@example.com",
  name: "Ada",
  provider: "google",
};

let finishRequests: Record<string, string>[] = [];

/** Open the login page as the server sends the browser back to it. */
function comeBack(...answers: Record<string, unknown>[]) {
  window.sessionStorage.setItem("evercode.sign-in-key.v1", "tab-key");
  window.history.replaceState(null, "", "/login#sign-in=ticket-1");
  server.use(
    http.post(`${API}/accounts/oauth/finish`, async ({ request }) => {
      finishRequests.push((await request.json()) as Record<string, string>);
      const { status = 200, ...body } = answers.shift() ?? {};
      return HttpResponse.json(body, { status: status as number });
    }),
  );
  open();
}

const open = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={["/login"]}>
        <LoginPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );

describe("Google and Apple on the login page", () => {
  beforeEach(() => {
    finishRequests = [];
    clearLocalVault();
    window.sessionStorage.clear();
    window.history.replaceState(null, "", "/login");
    Element.prototype.scrollIntoView = vi.fn();
    server.use(
      http.get(`${API}/accounts/oauth`, () =>
        HttpResponse.json({ google: true, apple: false }),
      ),
      http.get(`${API}/state`, () =>
        HttpResponse.json({ providers: [], providerCatalog: [] }),
      ),
    );
  });

  it("finishes a sign-in with the ticket and this tab's key", async () => {
    comeBack({ account: ACCOUNT, token: "account-token" });

    await screen.findByText("Add your model key");
    expect(finishRequests).toEqual([
      { ticket: "ticket-1", browserKey: "tab-key" },
    ]);
    expect(getAccountToken()).toBe("account-token");
    expect(getSession()).toMatchObject({ email: "ada@example.com" });
    // The account panel needs this record for sign-out and deletion.
    expect(getAccount()).toMatchObject({ provider: "google" });
    expect(window.location.hash).toBe("");
  });

  it("asks for a missing code, and says when it is wrong", async () => {
    const needs = { needs: "totp", message: "Enter the 6-digit code." };
    comeBack(needs, needs, { account: ACCOUNT, token: "account-token" });

    const code = await screen.findByLabelText(/Enter the 6-digit code/);
    const send = (value: string) => {
      fireEvent.change(code, { target: { value } });
      fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    };
    send("111111");
    expect(await screen.findByRole("alert")).toHaveTextContent(/not valid/);
    send("222222");

    await screen.findByText("Add your model key");
    expect(finishRequests.map(({ totp }) => totp)).toEqual([
      undefined,
      "111111",
      "222222",
    ]);
  });

  it("shows why a sign-in failed, and stays signed out", async () => {
    comeBack({ status: 400, error: "The Google sign-in was cancelled." });

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The Google sign-in was cancelled.",
    );
    expect(getSession()).toBeNull();
    expect(screen.getByTestId("login-google")).toBeEnabled();
  });

  it("shows the address to register when a sign-in is not set up", async () => {
    open();
    fireEvent.click(screen.getByTestId("login-apple"));
    expect(
      await screen.findByText(
        /\/evercode\/api\/accounts\/oauth\/apple\/callback/,
      ),
    ).toBeInTheDocument();
  });
});
