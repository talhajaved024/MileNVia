import nodemailer from "nodemailer";

export function gmailInviteSender({ GMAIL_USER, GMAIL_APP_PASSWORD }) {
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
  return async (email, link) => {
    const result = await smtp.sendMail({
      from: { name: "Project Management", address: user },
      to: { name: "", address: email },
      subject: "Your invitation to Project Management",
      text: `Your administrator invited you to Project Management. Open the link below to set your password. The link expires in one hour and can be used once.\n\n${link}`,
    });
    if (result.accepted.length !== 1) throw Error("Invitation unconfirmed");
  };
}
