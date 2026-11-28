import {parentPort,workerData} from 'node:worker_threads';
import {extractOfficialPagesInWorker} from './sc3-nba-official-injuries.mjs';
try{parentPort.postMessage({ok:true,pages:await extractOfficialPagesInWorker(workerData)});}catch{parentPort.postMessage({ok:false});}
