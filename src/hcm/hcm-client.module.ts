import { HttpModule } from '@nestjs/axios';
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HcmApiClient } from './hcm-api.client';

@Module({
  imports: [
    HttpModule.registerAsync({
      useFactory: (config: ConfigService) => ({
        timeout: config.get<number>('HCM_API_TIMEOUT_MS', 5000),
        maxRedirects: 0,
      }),
      inject: [ConfigService],
    }),
  ],
  providers: [HcmApiClient],
  exports: [HcmApiClient],
})
export class HcmClientModule {}
