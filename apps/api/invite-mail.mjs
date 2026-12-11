import nodemailer from "nodemailer";

export function gmailAccountLinkSender({ GMAIL_USER, GMAIL_APP_PASSWORD }) {
  if (!GMAIL_USER && !GMAIL_APP_PASSWORD) return null;
  const user = GMAIL_USER?.trim();
  const pass = GMAIL_APP_PASSWORD?.replaceAll(" ", "");
  if (!user || !/^[^@\s,;<>]+@[^@\s,;<>]+$/.test(user) || !pass)
    throw Error("Configure both GMAIL_USER and GMAIL_APP_PASSWORD");
  const smtp = nodemailer.createTransport({
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    auth: { user, pass },
    connectionTimeout: 5000,
    greetingTimeout: 5000,
    socketTimeout: 8000,
  });
  const messages = {
    reset: (link) => [
      "Reset your Mile & Via password",
      `Your administrator requested a password reset for your Mile&Via account. Open this link to choose a new password. It expires in one hour and can be used once. If you did not expect this message, contact your administrator.\n\n${link}`,
    ],
    forgot: (link) => [
      "Reset your Mile & Via password",
      `Someone asked to reset the password of your Mile&Via account from the sign-in page. Open this link to choose a new password. It expires in one hour and can be used once.\n\nIf you did not ask for this, ignore this email: your password stays the same.\n\n${link}`,
    ],
    "factor-disabled": (link) => [
      "Two-factor authentication was turned off on your Mile & Via account",
      `Your account now uses password-only sign-in. If you did not turn off two-factor authentication, contact your administrator immediately. You can enable it again in Settings → Security.\n\n${link}`,
    ],
    "factor-reset": (link) => [
      "Two-factor authentication was reset on your Mile & Via account",
      `Your administrator reset two-factor authentication on your Mile&Via account, for example after a lost phone. Sign in with your password and set it up again in Settings → Security.\n\nIf you did not ask for this, contact your administrator at once.\n\n${link}`,
    ],
    invite: (link) => [
      "Your invitation to Mile & Via",
      `Your administrator invited you to Mile&Via a project Management Tool. Open the link below to set your password. The link expires in one hour and can be used once.\n\n${link}`,
    ],
  };
  return async (email, link, purpose) => {
    const [subject, text] = (messages[purpose] ?? messages.invite)(link);
    const result = await smtp.sendMail({
      from: { name: "Mile & Via", address: user },
      to: { name: "", address: email },
      subject,
      text,
    });
    if (result.accepted.length !== 1) throw Error("Invitation unconfirmed");
  };
}
