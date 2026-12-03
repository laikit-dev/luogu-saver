import Router from 'koa-router';
import articleRouter from './article.router';
import pasteRouter from './paste.router';
import plazaRouter from './plaza.router';
import taskRouter from './task.router';
import workflowRouter from './workflow.router';
import censorshipRouter from './censorship.router';
import tokenRouter from './token.router';
import authRouter from './auth.router';
import userRouter from './user.router';
import searchRouter from './search.router';
import adminRouter from './admin.router';
import statsRouter from './stats.router';
import judgementRouter from './judgement.router';
import announcementRouter from './announcement.router';
import advertisementRouter from './advertisement.router';
import notificationRouter from './notification.router';
import deletionRequestRouter from './deletion-request.router';
import userNotificationRouter from './user-notification.router';
import archiveRouter from './archive.router';
import peerRouter from './peer.router';
import { DefaultState, Context } from 'koa';

const router = new Router<DefaultState, Context>();

const SUB_ROUTERS = [
    articleRouter,
    pasteRouter,
    plazaRouter,
    taskRouter,
    workflowRouter,
    censorshipRouter,
    tokenRouter,
    authRouter,
    userRouter,
    searchRouter,
    adminRouter,
    statsRouter,
    judgementRouter,
    announcementRouter,
    advertisementRouter,
    notificationRouter,
    deletionRequestRouter,
    userNotificationRouter,
    archiveRouter,
    peerRouter
];

for (const subRouter of SUB_ROUTERS) {
    router.use(subRouter.routes(), subRouter.allowedMethods());
}

export default router;
