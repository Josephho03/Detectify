/** Answers for when the AI service cannot be reached, for example because the OpenAI account has no credit left. */
const ANSWERS: [RegExp, string][] = [
  [
    /scam|blackmail|sextort|threat|extort|nude|intimate|revenge|police|victim|impersonat/i,
    `I'm sorry if this is happening to you. These steps help in most cases:

- Save the evidence first: screenshots, links, usernames, dates and the file itself.
- Do not pay and do not send anything else. Paying usually leads to more demands.
- Report the account or post to the platform. For intimate images, ask for urgent removal.
- Report it to the police. In Malaysia you can also call the National Scam Response Centre on 997.
- If "someone you know" is asking for money, call them back on a number you already had.

A scan can support your report, but it is not proof on its own.`,
  ],
  [
    /upload|privacy|private|stor(e|ed|age)|keep my|save my|my (photo|picture|video|file|data)/i,
    `No, your photo or video is not uploaded. The scan runs in your own browser, and the file stays on your device.

If you are logged in, only the result is saved to your history: the date, the type of file, the verdict and the score.`,
  ],
  [
    /suspicious/i,
    `"Suspicious" means a score from 50 to 79. That is above the normal range for real faces, but not high enough for a firm call.

- Look at the heatmap and the reasons under the result.
- Scan the original file if you can. Screenshots and forwarded copies lose detail.
- Search for the picture online to find where it first appeared.`,
  ],
  [
    /(what|how).*(should|do|can) i|(got|get|have).*(deepfake|fake|manipulated)|next step|verify|double.?check/i,
    `Treat the result as a warning sign, not proof. Then check it another way:

- Find the original. Search for the picture, or look for the full video from the official account.
- Ask the person in it, on a number or account you already trust.
- Look at the edges of the face, the teeth, the ears and the light on both sides.
- Do not share it until you are sure.`,
  ],
  [
    /score|number|percent|confiden|mean/i,
    `The suspicion score runs from 0 to 100. It is not the chance that something is fake. It shows how unusual a face looks next to real ones:

- **Below 50:** in the normal range for real faces. That lowers the risk but proves nothing.
- **50 to 79:** suspicious. Check it another way.
- **80 or more:** likely manipulated. Only a few real faces score this high.

Two detectors look for different kinds of fakes, and the higher score counts.`,
  ],
  [
    /accura|reliab|wrong|mistake|trust|correct|sure|midjourney|chatgpt|gemini|diffusion/i,
    `Detectify makes mistakes in both directions, so never use it as the only basis for a decision.

It works best on clear, front-facing faces. It is weaker on small or heavily compressed faces, and on pictures from newer AI image generators. The Accuracy page shows how often it was right in tests, including the kinds of fakes it misses.`,
  ],
  [
    /no face|face (was )?not|can(no|')t find/i,
    `Detectify only examines faces. If it finds none, try a sharper picture with the face turned to the camera, or crop closer to the face. It cannot judge voices, text or pictures without people.`,
  ],
  [
    /video|clip|frame/i,
    `For a video, 16 frames are checked along its length, and each person is followed from frame to frame. The average decides, so one odd frame cannot change the verdict. The chart under the result shows the score over time. Select a point to jump to that moment.`,
  ],
  [
    /account|log ?in|sign|history|password/i,
    `You do not need an account to scan. If you log in, your results are kept on the History page, where you can also export them. Forgot your password? Use the link on the login page.`,
  ],
  [
    /deep ?fake|face ?swap|ai.generated|synthetic/i,
    `A deepfake is a picture, video or voice made or changed with AI so that someone appears to do or say something that never happened. Common types are swapped faces, changed expressions or lip movements, and faces that are completely invented.

They are often used in scams, so be careful with any message that is urgent, secret and about money.`,
  ],
]

const ANYTHING_ELSE = `I can help with these questions:

- What does the suspicion score mean?
- What should I do if a result says "likely manipulated"?
- Is my photo uploaded?
- How accurate is Detectify?
- What is a deepfake?`

export const preparedAnswer = (question: string) =>
  `*The live assistant is offline right now, so this is a prepared answer.*\n\n${ANSWERS.find(([topic]) => topic.test(question))?.[1] ?? ANYTHING_ELSE}`
