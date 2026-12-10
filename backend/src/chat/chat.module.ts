import { Module } from '@nestjs/common';
import { ChatController } from './chat.controller';
import { ChatService } from './chat.service';

// InboxModule and FeaturesModule are global: LiveChanges, PushService and FeaturesService are injected directly.
@Module({ controllers: [ChatController], providers: [ChatService] })
export class ChatModule {}
