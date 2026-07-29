'use strict'

//-------------

require('dotenv').config();

//--
const express = require('express');
const bodyParser = require('body-parser')
const app = express();
require('express-ws')(app);

app.use(bodyParser.json());

const webSocket = require('ws');

//--

const axios = require('axios');
const fsp = require('fs').promises;
const moment = require('moment');

//---- CORS policy - Update this section as needed ----

app.use(function (req, res, next) {
  res.header("Access-Control-Allow-Origin", "*");
  res.header("Access-Control-Allow-Headers", "Origin, X-Requested-With, Content-Type, Accept");
  res.header("Access-Control-Allow-Methods", "OPTIONS,GET,POST,PUT,DELETE");
  res.header("Access-Control-Allow-Headers", "Content-Type, Access-Control-Allow-Headers, Authorization, X-Requested-With");
  next();
});

//-------------------------------------------------------------------------

// ONLY if needed - For self-signed certificate in chain - In test environment
// Must leave next line as a comment in production environment
// process.env.NODE_TLS_REJECT_UNAUTHORIZED = 0;

//--- Record all audio ? --

let recordAllAudio = false;
if (process.env.RECORD_ALL_AUDIO == "true") { recordAllAudio = true };

//---- AssemblyAI ----

const aaiApiKey = process.env.ASSEMBLYAI_API_KEY;
const aaiTokenServer = process.env.ASSEMBLYAI_TOKEN_SERVER;
const aaiWsServer = process.env.ASSEMBLYAI_WS_SERVER;
const aaiAsrLanguage = process.env.ASSEMBLYAI_ASR_LANGUAGE;
const aaiDiarize = process.env.ASSEMBLYAI_ASR_DIARIZE;
const aaiSpeechModel = process.env.ASSEMBLY_SPEECH_MODEL;

//=============================================================================================================

//--- Websocket server (for WebSockets from Vonage Voice API or Video API platform)- AssemblyAI transcribe live streaming audio ---

app.ws('/socket', async (ws, req) => {

  const peerUuid = req.query.peer_uuid;
  const webhookUrl = req.query.webhook_url;

  //--

  let xCustomFields = [];
  let customQueryParams = '';

  for (const queryParameter in req.query){    
    if (`${queryParameter}`.substring(0, 2) == 'x_') {
      xCustomFields.push(`"${queryParameter}": "${req.query[`${queryParameter}`]}"`);
    }
  };

  customQueryParams = "{" + xCustomFields.join(", ") + "}";
  console.log('>>> websocket custom query parameters:', customQueryParams);

  //--------

  let audioFromVgFileName;

  console.log('>>> Record all calls by default:', recordAllAudio);

  if (recordAllAudio) {

    //-- audio recording file -- 
    //-- here, you may create your own file name template after './recordings/'
    audioFromVgFileName = './recordings/' + moment(Date.now()).format('YYYY-MM-DD_HH-mm-ss-SSS') + '_peer-uuid_' + peerUuid + '.raw'; // using server local time
    // const audioFromVgFileName = './recordings/' + moment.utc(Date.now()).format('YYYY-MM-DD_HH-mm-ss-SSS') + '_peer-uuid_' + peerUuid + '.raw'; // using UTC

    try {
      await fsp.writeFile(audioFromVgFileName, '');
    } catch(e) {
      console.log('>>> Error creating file', audioFromVgFileName, e);
    }

  }

  //--------

  let packetBuffer = [];
  // let disablePartialsTimer = null;

  //--

  // let aaiToken = null;

  // try { 
    
  //   const response = await axios.get(`https://${aaiTokenServer}`,
  //     {
  //       params: {
  //         "expires_in_seconds": 60, 
  //       },
  //       headers: {
  //         "Authorization": aaiApiKey,
  //       }
  //     }
  //   );
    
  //   aaiToken = response.data.token;
    
  //   // debug
  //   // console.log('Assembly AI token:', aaiToken);
  
  // } catch (error) {
    
  //   console.log('\n>>> Failed to get an AssemblyAI Token:', error);
  
  // }

  //--

  let aaiSessionDiarize;

  if (req.query.diarize == "true") {
    // ability to override to true on a per session basis (per incoming WebSocket)
    aaiSessionDiarize = true;
  } else {
    aaiSessionDiarize = aaiDiarize;
  }

  console.log('>>> AssemblyAI ASR diarize:', aaiSessionDiarize);

  //--

  // ability to override language code on a per session basis (per incoming WebSocket)
  const aaiSessionAsrLanguageCode = req.query.asr_language_code || aaiAsrLanguage ;

  console.log('>>> AssemblyAI ASR language code:', aaiSessionAsrLanguageCode);

  //--

  let aaiWsOpen = false;

  //--

  console.log('>>> Vonage WebSocket connected with');
  console.log('peer call uuid:', peerUuid);

  //--

  console.log('Creating WebSocket connection to AssemblyAI');

  // const aaiWsUri = aaiWsServer + '?token=' + aaiToken + '&speech_model=' + aaiSpeechModel +
  // '&language_codes=' + `[${aaiSessionAsrLanguageCode}]` + '&encoding=pcm_s16le&sample_rate=16000';

  const aaiWsUri = aaiWsServer + '?speech_model=' + aaiSpeechModel + '&language_codes=' + `[${aaiSessionAsrLanguageCode}]` + '&encoding=pcm_s16le&sample_rate=16000';
 
  // console.log('AssemblyAI WebSocket URI:', aaiWsUri);

  const wsAAI = new webSocket("wss://" + aaiWsUri, {
    "headers": {"Authorization": aaiApiKey}
    // "headers": {"Authorization": "Bearer " + aaiToken}
  });

  //--

  wsAAI.on('error', async (event) => {

    console.log('WebSocket to AssemblyAI error:', event);

  });  

  //-- 

  wsAAI.on('open', () => {
      console.log('WebSocket to AssemblyAI opened');
      aaiWsOpen = true;
  });

  //--

  wsAAI.on('message', async(msg, isBinary) =>  {

    // debug
    // console.log("\nReceived AssemblyAI data:", msg);

    // debug
    // console.log("\nReceived AssemblyAI data is binary:", isBinary);

    const parsedResult = JSON.parse(msg);

    // if (parsedResult.end_of_turn && transcript != undefined) {
    if (parsedResult.end_of_turn) {

      console.log("\n>>> uuid:", peerUuid);
      const transcript = parsedResult.transcript;
      console.log(">>> transcript:", transcript);

      const result = {
        'transcript': transcript,
        'callUuid': peerUuid
      };

      // return custom properties
      const cParameters2 = JSON.parse(customQueryParams);
      // console.log('cParameters:', cParameters2);

      for (let key in cParameters2) {
        if (cParameters2.hasOwnProperty(key)) {
            // console.log(key + " -> " + cParameters2[key]);
            result[key] =  cParameters2[key];
        }
      } 
    
      // console.log("\nresult:", JSON.stringify(result));

      try {
        const status = await axios.post(webhookUrl, JSON.stringify(result),
          {
            headers: {
              'Content-Type': 'application/json',
              'Accept': 'application/json'
            }
          });
        // console.log("HTTP POST status:", status);
      } 
      catch (err) {
        console.log("HTTP POST  error: ", err);
      }

    }  

  });

  //--

  wsAAI.on('close', async () => {

    aaiWsOpen = false; // stop sending audio payload to AssemblyAI platform

    // clearInterval(disablePartialsTimer);
    
    console.log("AssemblyAI WebSocket closed");
  });


  //---------------

  ws.on('message', async (msg) => {
    
    if (typeof msg === "string") {
    
      console.log("\n>>> Vonage Websocket text message:", msg);
    
    } else {

      // to be optimized
      const packet = Buffer.isBuffer(msg) ? msg : Buffer.from(msg);

      packetBuffer.push(packet);

      // buffer size of 3 packets (60 ms) to comply with the minimum of 50 ms of audio payload for AssemblyAI
      
      // debug
      // console.log(`Buffered packets ${packetBuffer.length}/3`)

      // Flush buffer when it reaches BUFFER_SIZE
      if (packetBuffer.length >= 3) {
      
        // flushBuffer();
        const batch = packetBuffer.splice(0, 3);

        const combined = Buffer.concat(batch);
        
        if (aaiWsOpen) {
          wsAAI.send(combined, { binary: true });
        }  

        // debug
        // console.log(`Flushed ${batch.length} packets`);
      }

      //------

      if (recordAllAudio) {

        try {
          fsp.appendFile(audioFromVgFileName, msg, 'binary');
        } catch(error) {
          console.log(">>> Error writing to file", audioFromVgFileName, error);
        }
      }

    }

  });

  //--

  ws.on('close', async () => {

    aaiWsOpen = false;

    wsAAI.close();
    
    console.log("Vonage WebSocket closed");
  });

  //--
  //- Tested this, it does not really work  
  //- Trying to diminish the number of interim transcripts results from AssemblyAI
  //- Online threads seem to say this would work, and only with universal-x-x-pro speech model

  // disablePartialsTimer = setInterval( () => {

  //   if (aaiWsOpen) {
  //     wsAAI.send(
  //       JSON.stringify(
  //         {
  //           "type": "UpdateConfiguration",
  //           "continuous_partials": false
  //         }
  //       )  
  //       ,
  //       { binary: false }
  //     );
  //   }  

  // }, 3000)  // send every ~3 seconds

});

//--- If this application is hosted on VCR (Vonage Cloud Runtime) serverless infrastructure --------

app.get('/_/health', async(req, res) => {

  res.status(200).send('Ok');

});

//=========================================

const port = process.env.VCR_PORT || process.env.PORT || 6000;

app.listen(port, () => console.log(`Connector application listening on port ${port}!`));

//------------

