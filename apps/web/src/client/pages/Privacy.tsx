import { Link } from "../ui";

const CONTACT = "david@rising.sh";

const mail = <a href={`mailto:${CONTACT}`}>{CONTACT}</a>;

/**
 * Each claim here describes what the worker or the extension does. Change this
 * page in the same change that alters what Verbatim collects, keeps or sends.
 */
export function PrivacyPage() {
  return (
    <div className="document-shell">
      <header className="document-bar">
        <Link href="/" className="brand">
          <span className="brand-mark" aria-hidden="true">
            V
          </span>
          Verbatim
        </Link>
      </header>
      <main>
        <article className="document">
          <h1>Privacy policy</h1>
          <p className="muted">Updated 11 December 2026</p>

          <p>
            Verbatim, at verbatim.rising.sh, records English lessons held on Google Meet so a tutor and a
            student can review them together. rising.sh runs it. This page covers the website and the Verbatim
            Capture extension for Chrome. Questions go to {mail}.
          </p>

          <h2>Signing in</h2>
          <ul>
            <li>
              You sign in with Google. Verbatim asks for <code>openid</code>, <code>email</code> and{" "}
              <code>profile</code>.
            </li>
            <li>
              It keeps your email address, the name on your Google account and the address of your Google
              photo. You can change the name in Settings. It keeps no Google token.
            </li>
            <li>A signed cookie keeps you signed in for 30 days, or until you sign out.</li>
            <li>
              A request with a wrong extension token is counted against its IP address for up to 30 minutes,
              to stop token guessing.
            </li>
          </ul>

          <h2>What a lesson keeps</h2>
          <p>
            A tutor and a student pair up with an invite code. A lesson starts only when both of them have
            turned on recording in Settings. Turning it off stops new lessons from starting.
          </p>
          <ul>
            <li>The captions Google Meet shows during the call, each with the speaker name Meet gives it.</li>
            <li>
              The call audio: the sound of the Meet tab and your microphone. Chrome records a tab only after
              you click the extension's toolbar button on it or press its shortcut.
            </li>
            <li>The notes the tutor writes on the lesson, and the interview questions and scores.</li>
            <li>
              When the tutor analyses a lesson, the words WhisperX heard in its recording, each with its time
              and how sure the model was.
            </li>
            <li>A recording the author of a note makes of how its words should sound.</li>
            <li>The takes the student records to practise a line, and their pronunciation scores.</li>
            <li>
              The takes either of you records to practise a topic or reading of a lesson plan, and the scores
              of reading takes.
            </li>
          </ul>
          <p>Only the tutor and the student of a pair can open its lessons, recordings and notes.</p>

          <h2>The Chrome extension</h2>
          <p>
            Verbatim Capture reads the captions on <code>meet.google.com</code> and records the call audio. It
            sends them only to verbatim.rising.sh. It asks Chrome for these permissions:
          </p>
          <ul>
            <li>
              <code>storage</code> keeps its sign-in token on your computer, and the state of a recording in
              progress until Chrome closes.
            </li>
            <li>
              <code>tabCapture</code> and <code>offscreen</code> record the Meet tab's audio after you click
              the toolbar button or press its shortcut.
            </li>
            <li>
              <code>tabs</code> and <code>alarms</code> open the connect page and keep sending captions while
              a lesson runs.
            </li>
          </ul>
          <p>
            Verbatim keeps only a hash of the extension's token. Settings lists each connected extension and
            revokes it.
          </p>

          <h2>Services that handle your data</h2>
          <ul>
            <li>Cloudflare hosts Verbatim and stores its database and recordings.</li>
            <li>
              When the tutor asks for an analysis of a lesson, Replicate transcribes its recording with
              WhisperX. Replicate fetches the audio through a link that works only while that analysis runs.
            </li>
            <li>
              To score a practice take, Verbatim sends the take and the words it reads to an OpenPronounce
              service on Modal.
            </li>
            <li>Neither Replicate nor Modal gets your name or email address.</li>
          </ul>
          <p>Verbatim shows no ads, sells no data and runs no analytics.</p>

          <h2>Deleting your data</h2>
          <ul>
            <li>
              Deleting a note, a practice take or a question removes it at once, with its recordings. A lesson
              recording that is replaced is deleted, with the words heard in it.
            </li>
            <li>
              Settings downloads everything you wrote and studied as one file: your lessons with their
              transcripts, notes and plans, your cards and your practice scores. Recordings are not in the
              file.
            </li>
            <li>
              Leaving your partner keeps your past lessons for both of you to read. Nobody can change them
              after that. Lessons you planned and did not hold are deleted, with their practice takes.
            </li>
            <li>
              Deleting your account in Settings happens at once. It removes your name, email address, Google
              photo, cards, practice takes and retries. A lesson you shared stays with your partner, with its
              transcript, notes and recording, and shows you as “Former tutor” or “Former student”. When both
              people of a lesson have deleted their accounts, the lesson is deleted.
            </li>
            <li>Write to {mail} with any other request about your data.</li>
          </ul>
        </article>
      </main>
    </div>
  );
}
