import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PhoneOtpFlow } from "../src/components/PhoneOtpFlow";
import { setLang } from "../src/i18n";
import { normalizePhoneNumber, PhoneOtpError } from "../src/phoneAuth";
import * as phoneAuthModule from "../src/phoneAuth";
import * as services from "../src/services";

afterEach(() => {
  setLang("en");
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("normalizePhoneNumber", () => {
  it("normalizes Indian mobile numbers to E.164 with +91 default", () => {
    expect(normalizePhoneNumber("9876543210")).toEqual({ ok: true, e164: "+919876543210" });
    expect(normalizePhoneNumber("98765 43210")).toEqual({ ok: true, e164: "+919876543210" });
    expect(normalizePhoneNumber("09876543210")).toEqual({ ok: true, e164: "+919876543210" });
    expect(normalizePhoneNumber("91 98765-43210")).toEqual({ ok: true, e164: "+919876543210" });
    expect(normalizePhoneNumber("+919876543210")).toEqual({ ok: true, e164: "+919876543210" });
  });

  it("supports international numbers and rejects invalid ones", () => {
    expect(normalizePhoneNumber("4155550100", "+1")).toEqual({ ok: true, e164: "+14155550100" });
    expect(normalizePhoneNumber("+447700900077")).toEqual({ ok: true, e164: "+447700900077" });
    expect(normalizePhoneNumber("12345")).toEqual({ ok: false, errorKey: "phone.err.invalidNumber" });
    expect(normalizePhoneNumber("abc")).toEqual({ ok: false, errorKey: "phone.err.invalidNumber" });
  });
});

describe("PhoneOtpFlow", () => {
  const props = {
    supabaseUrl: "https://demo.supabase.co",
    supabasePublishableKey: "sb_publishable_demo",
  };

  it("completes two-step OTP sign-in with paste, change number, and resend cooldown", async () => {
    const sendSpy = vi.spyOn(phoneAuthModule, "sendPhoneOtp").mockResolvedValue(undefined);
    const verifySpy = vi.spyOn(phoneAuthModule, "verifyPhoneOtp").mockResolvedValue("sb-access-token-123");
    const loginSpy = vi.spyOn(services, "loginWithPhone").mockResolvedValue({
      access_token: "app-jwt-token",
      user: { id: "u1", name: "+91 98765 43210", phone: "+919876543210", role: "citizen" },
    });
    const onLoginSuccess = vi.fn();

    render(<PhoneOtpFlow mode="login" {...props} onLoginSuccess={onLoginSuccess} />);

    // Invalid number shows validation message
    fireEvent.change(screen.getByLabelText("Mobile number"), { target: { value: "123" } });
    fireEvent.click(screen.getByRole("button", { name: /Send verification code/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/valid mobile number/i);
    expect(sendSpy).not.toHaveBeenCalled();

    // Valid number sends OTP and advances to Step 2
    fireEvent.change(screen.getByLabelText("Mobile number"), { target: { value: "98765 43210" } });
    fireEvent.click(screen.getByRole("button", { name: /Send verification code/i }));
    await waitFor(() => expect(sendSpy).toHaveBeenCalledWith(props, "+919876543210"));
    expect(await screen.findByText(/\+919876543210/)).toBeInTheDocument();

    // Resend button starts in cooldown
    expect(screen.getByRole("button", { name: /Resend code in 30s/i })).toBeDisabled();

    // Change number goes back to Step 1
    fireEvent.click(screen.getByRole("button", { name: /Change number/i }));
    expect(screen.getByLabelText("Mobile number")).toBeInTheDocument();

    // Re-send and paste 6-digit OTP
    fireEvent.click(screen.getByRole("button", { name: /Send verification code/i }));
    const otpInput = await screen.findByLabelText("Verification code");
    fireEvent.paste(otpInput, { clipboardData: { getData: () => "123 456" } });
    expect((otpInput as HTMLInputElement).value).toBe("123456");

    fireEvent.click(screen.getByRole("button", { name: /Verify & sign in/i }));
    await waitFor(() => expect(verifySpy).toHaveBeenCalledWith(props, "+919876543210", "123456"));
    expect(loginSpy).toHaveBeenCalledWith("sb-access-token-123");
    expect(onLoginSuccess).toHaveBeenCalledTimes(1);
  });

  it("shows clear errors for rate limit, expired code, and account-already-linked conflict", async () => {
    vi.spyOn(phoneAuthModule, "sendPhoneOtp")
      .mockRejectedValueOnce(new PhoneOtpError("rate_limit"))
      .mockResolvedValueOnce(undefined);
    vi.spyOn(phoneAuthModule, "verifyPhoneOtp")
      .mockRejectedValueOnce(new PhoneOtpError("expired_code"))
      .mockResolvedValueOnce("sb-token-link");
    vi.spyOn(services, "linkPhoneAccount").mockRejectedValueOnce(
      new Error("This phone number is already linked to another NagarSaathi account."),
    );

    render(<PhoneOtpFlow mode="link" {...props} />);

    fireEvent.change(screen.getByLabelText("Mobile number"), { target: { value: "9876543210" } });
    fireEvent.click(screen.getByRole("button", { name: /Send verification code/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Too many SMS requests/i);

    fireEvent.click(screen.getByRole("button", { name: /Send verification code/i }));
    const otpInput = await screen.findByLabelText("Verification code");
    fireEvent.change(otpInput, { target: { value: "654321" } });
    fireEvent.click(screen.getByRole("button", { name: /Verify & link phone/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/expired/i);

    fireEvent.click(screen.getByRole("button", { name: /Verify & link phone/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/already linked to another/i);
  });
});
